import {
  RECEIPT_BUCKET,
  STATEMENT_BUCKET,
  type StorageAdminClient,
} from "./storage.ts";

export const RETENTION_DAYS = 7;
export const CLEANUP_BATCH_SIZE = 100;
export const CLEANUP_MAX_LOOPS = 100;

export type CleanupResult = {
  batches_executed: number;
  dry_run: boolean;
  failed: number;
  inspected: number;
  photos_failed: number;
  photos_inspected: number;
  photos_removed: number;
  removed: number;
  statements_failed: number;
  statements_inspected: number;
  statements_removed: number;
};

export type CleanupOptions = {
  batchSize?: number;
  dryRun?: boolean;
  maxLoops?: number;
  now?: () => Date;
  retentionDays?: number;
};

type AttachmentRow = {
  id: string;
  storage_bucket: string;
  storage_path: string;
};

type DraftReceiptRow = {
  id: string;
  storage_path: string;
};

type StatementImportRow = {
  id: string;
  storage_bucket: string | null;
  storage_path: string | null;
};

type QueryResponse<T> = Promise<{ data: T[] | null; error: unknown }>;
type MutationResponse = Promise<{ error: unknown }>;

export type CleanupSelectBuilder<T> = {
  eq: (col: string, val: unknown) => CleanupSelectBuilder<T>;
  in: (col: string, vals: readonly unknown[]) => CleanupSelectBuilder<T>;
  is: (col: string, val: null) => CleanupSelectBuilder<T>;
  lt: (col: string, val: string) => CleanupSelectBuilder<T>;
  not: (col: string, op: string, val: null) => CleanupSelectBuilder<T>;
  order: (
    col: string,
    opts?: { ascending?: boolean },
  ) => CleanupSelectBuilder<T>;
  range: (from: number, to: number) => QueryResponse<T>;
};

export type CleanupAdminClient = StorageAdminClient & {
  from: (table: string) => {
    delete: () => { eq: (col: string, val: string) => MutationResponse };
    select: (columns: string) => CleanupSelectBuilder<Record<string, unknown>>;
    update: (
      patch: Record<string, unknown>,
    ) => { eq: (col: string, val: string) => MutationResponse };
  };
};

async function drainBatchStream<T extends { id: string }>(
  fetchPage: (offset: number, batchSize: number) => QueryResponse<T>,
  processRow: (row: T) => Promise<boolean>,
  options: {
    batchSize: number;
    dryRun: boolean;
    maxLoops: number;
  },
): Promise<{
  batches: number;
  failed: number;
  inspected: number;
  removed: number;
}> {
  let batches = 0;
  let inspected = 0;
  let removed = 0;
  let failed = 0;
  let offset = 0;
  const seenIds = new Set<string>();

  for (let loop = 0; loop < options.maxLoops; loop += 1) {
    const { data, error } = await fetchPage(offset, options.batchSize);
    batches += 1;
    if (error) {
      failed += 1;
      break;
    }

    const page = data ?? [];
    if (page.length === 0) break;

    let keptInPage = 0;
    for (const row of page) {
      if (seenIds.has(row.id)) {
        keptInPage += 1;
        continue;
      }
      seenIds.add(row.id);
      inspected += 1;

      if (options.dryRun) {
        keptInPage += 1;
        continue;
      }

      const ok = await processRow(row);
      if (ok) {
        removed += 1;
      } else {
        failed += 1;
        keptInPage += 1;
      }
    }

    if (page.length < options.batchSize) break;
    offset += keptInPage;
  }

  return { batches, failed, inspected, removed };
}

/**
 * Full-drain orphan cleanup across:
 * 1. Stale pending/uploading/failed `transaction_attachments` (> retentionDays)
 * 2. Orphan or expired unattached `draft_receipts`
 * 3. Unretained `statement_imports` (> retentionDays, `source_retained = false`)
 *
 * Always deletes the Storage object BEFORE deleting or nulling its metadata row.
 */
export async function runFullOrphanCleanup(
  admin: CleanupAdminClient,
  options: CleanupOptions = {},
): Promise<CleanupResult> {
  const dryRun = options.dryRun === true;
  const batchSize = options.batchSize ?? CLEANUP_BATCH_SIZE;
  const maxLoops = options.maxLoops ?? CLEANUP_MAX_LOOPS;
  const retentionDays = options.retentionDays ?? RETENTION_DAYS;
  const now = options.now?.() ?? new Date();
  const nowIso = now.toISOString();
  const cutoff = new Date(
    now.getTime() - retentionDays * 24 * 60 * 60 * 1_000,
  ).toISOString();

  const attachmentsStats = await drainBatchStream<AttachmentRow>(
    (offset, limit) =>
      admin
        .from("transaction_attachments")
        .select("id, storage_bucket, storage_path")
        .in("upload_status", ["pending", "uploading", "failed"])
        .lt("updated_at", cutoff)
        .order("updated_at", { ascending: true })
        .range(offset, offset + limit - 1) as QueryResponse<AttachmentRow>,
    async (attachment) => {
      const { error: storageError } = await admin.storage
        .from(attachment.storage_bucket || RECEIPT_BUCKET)
        .remove([attachment.storage_path]);
      if (storageError) return false;

      const { error: deleteError } = await admin
        .from("transaction_attachments")
        .delete()
        .eq("id", attachment.id);
      return !deleteError;
    },
    { batchSize, dryRun, maxLoops },
  );

  const deleteDraftReceipt = async (photo: DraftReceiptRow) => {
    const { error: storageError } = await admin.storage
      .from(RECEIPT_BUCKET)
      .remove([photo.storage_path]);
    if (storageError) return false;

    const { error: rowError } = await admin
      .from("draft_receipts")
      .delete()
      .eq("id", photo.id);
    return !rowError;
  };

  const deletedDraftPhotosStats = await drainBatchStream<DraftReceiptRow>(
    (offset, limit) =>
      admin
        .from("draft_receipts")
        .select("id, storage_path")
        .is("attached_at", null)
        .is("draft_id", null)
        .order("id", { ascending: true })
        .range(offset, offset + limit - 1) as QueryResponse<DraftReceiptRow>,
    deleteDraftReceipt,
    { batchSize, dryRun, maxLoops },
  );

  const expiredDraftPhotosStats = await drainBatchStream<DraftReceiptRow>(
    (offset, limit) =>
      admin
        .from("draft_receipts")
        .select("id, storage_path, transaction_drafts!inner(expires_at)")
        .is("attached_at", null)
        .lt("transaction_drafts.expires_at", nowIso)
        .order("id", { ascending: true })
        .range(offset, offset + limit - 1) as QueryResponse<DraftReceiptRow>,
    deleteDraftReceipt,
    { batchSize, dryRun, maxLoops },
  );

  const statementsStats = await drainBatchStream<StatementImportRow>(
    (offset, limit) =>
      admin
        .from("statement_imports")
        .select("id, storage_bucket, storage_path")
        .eq("source_retained", false)
        .not("storage_path", "is", null)
        .lt("updated_at", cutoff)
        .order("updated_at", { ascending: true })
        .range(offset, offset + limit - 1) as QueryResponse<StatementImportRow>,
    async (statement) => {
      if (!statement.storage_path) return true;
      const { error: storageError } = await admin.storage
        .from(statement.storage_bucket || STATEMENT_BUCKET)
        .remove([statement.storage_path]);
      if (storageError) return false;

      const { error: updateError } = await admin
        .from("statement_imports")
        .update({ storage_path: null })
        .eq("id", statement.id);
      return !updateError;
    },
    { batchSize, dryRun, maxLoops },
  );

  return {
    batches_executed:
      attachmentsStats.batches +
      deletedDraftPhotosStats.batches +
      expiredDraftPhotosStats.batches +
      statementsStats.batches,
    dry_run: dryRun,
    failed: attachmentsStats.failed,
    inspected: attachmentsStats.inspected,
    photos_failed:
      deletedDraftPhotosStats.failed + expiredDraftPhotosStats.failed,
    photos_inspected:
      deletedDraftPhotosStats.inspected + expiredDraftPhotosStats.inspected,
    photos_removed:
      deletedDraftPhotosStats.removed + expiredDraftPhotosStats.removed,
    removed: attachmentsStats.removed,
    statements_failed: statementsStats.failed,
    statements_inspected: statementsStats.inspected,
    statements_removed: statementsStats.removed,
  };
}

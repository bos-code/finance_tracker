export const RECEIPT_BUCKET = "transaction-receipts";
export const STATEMENT_BUCKET = "statement-imports";
export const STORAGE_BATCH_SIZE = 100;
const LIST_PAGE_SIZE = 1000;

export type StorageListEntry = {
  id: string | null;
  name: string;
};

export type StorageBucketClient = {
  list: (
    path?: string,
    options?: { limit?: number; offset?: number },
  ) => Promise<{
    data: StorageListEntry[] | null;
    error: unknown;
  }>;
  remove: (paths: string[]) => Promise<{ error: unknown }>;
};

export type StorageAdminClient = {
  storage: {
    from: (bucket: string) => StorageBucketClient;
  };
};

/**
 * Recursively lists every object path under `prefix` inside a Supabase Storage
 * bucket using paginated `list` calls. Folders are identified by `id === null`.
 */
export async function listBucketPrefixPaths(
  admin: StorageAdminClient,
  bucket: string,
  prefix: string,
): Promise<string[]> {
  const cleanPrefix = prefix.replace(/\/+$/, "");
  const discovered: string[] = [];
  const queue: string[] = [cleanPrefix];

  while (queue.length > 0) {
    const current = queue.shift()!;
    let offset = 0;

    while (true) {
      const { data, error } = await admin.storage
        .from(bucket)
        .list(current, { limit: LIST_PAGE_SIZE, offset });
      if (error) throw error;
      if (!data || data.length === 0) break;

      for (const item of data) {
        const fullPath = current ? `${current}/${item.name}` : item.name;
        if (item.id === null) {
          queue.push(fullPath);
        } else {
          discovered.push(fullPath);
        }
      }

      if (data.length < LIST_PAGE_SIZE) break;
      offset += data.length;
    }
  }

  return discovered;
}

/**
 * Removes deduplicated storage paths from `bucket` in bounded batches.
 */
export async function removeBucketPaths(
  admin: StorageAdminClient,
  bucket: string,
  paths: readonly string[],
): Promise<number> {
  const unique = [...new Set(paths.filter((path) => path.length > 0))];
  for (let index = 0; index < unique.length; index += STORAGE_BATCH_SIZE) {
    const batch = unique.slice(index, index + STORAGE_BATCH_SIZE);
    const { error } = await admin.storage.from(bucket).remove(batch);
    if (error) throw error;
  }
  return unique.length;
}

/**
 * Removes user-owned objects across multiple buckets, enforcing `${userId}/`
 * prefix ownership before issuing any Storage delete.
 */
export async function clearMultiBucketUserPaths(
  admin: StorageAdminClient,
  userId: string,
  bucketPaths: Record<string, readonly string[]>,
): Promise<number> {
  const prefix = `${userId}/`;
  let totalRemoved = 0;

  for (const [bucket, rawPaths] of Object.entries(bucketPaths)) {
    const owned = rawPaths.filter((path) => path.startsWith(prefix));
    if (owned.length > 0) {
      totalRemoved += await removeBucketPaths(admin, bucket, owned);
    }
  }

  return totalRemoved;
}

import type {
  TransactionDraftContract,
  TransactionRecord,
  TransactionType,
} from "@/contracts/backend";
import { BackendError, toBackendError } from "../../services/backend/errors.ts";

import {
  transactionInsertFromDraft,
  type FinalizeDraftContext,
} from "./draft-finalization.ts";

export type ConfirmTransactionDraftRpcArgs = {
  p_account_id: string;
  p_amount: number;
  p_base_currency_code: string;
  p_category_id: string;
  p_currency_code: string;
  p_draft_id: string;
  p_exchange_rate: number;
  p_note: string;
  p_transaction_date: string;
  p_type: TransactionType;
  p_workspace_id: string;
};

export type AtomicDraftConfirmationResult = {
  draft: TransactionDraftContract;
  transaction: TransactionRecord;
};

export type ConfirmDraftRpcInvoker = (
  fnName: "confirm_transaction_draft",
  params: ConfirmTransactionDraftRpcArgs,
) => Promise<{
  data: unknown;
  error: unknown;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseConfirmationResult(
  data: unknown,
): AtomicDraftConfirmationResult | null {
  if (!isRecord(data)) return null;
  if (!isRecord(data.draft) || !isRecord(data.transaction)) return null;
  if (typeof data.draft.id !== "string" || typeof data.transaction.id !== "string") {
    return null;
  }
  return {
    draft: data.draft as unknown as TransactionDraftContract,
    transaction: data.transaction as unknown as TransactionRecord,
  };
}

export async function confirmTransactionDraftAtomically({
  context,
  draft,
  invokeRpc,
}: {
  context: FinalizeDraftContext;
  draft: TransactionDraftContract;
  invokeRpc: ConfirmDraftRpcInvoker;
}): Promise<AtomicDraftConfirmationResult> {
  const insert = transactionInsertFromDraft(draft, context);

  const { data, error } = await invokeRpc("confirm_transaction_draft", {
    p_account_id: insert.account_id,
    p_amount: insert.amount,
    p_base_currency_code: insert.base_currency_code,
    p_category_id: insert.category_id,
    p_currency_code: insert.currency_code,
    p_draft_id: draft.id,
    p_exchange_rate: insert.exchange_rate,
    p_note: insert.note,
    p_transaction_date: insert.transaction_date,
    p_type: insert.type,
    p_workspace_id: insert.workspace_id,
  });

  if (error) {
    const mapped = toBackendError(error, "DRAFT_WRITE_FAILED");
    const rawMessage =
      isRecord(error) && typeof error.message === "string" ? error.message : "";
    if (
      mapped.code === "CONFLICT" &&
      rawMessage.toLowerCase().includes("already confirmed with different")
    ) {
      throw new BackendError({
        cause: error,
        code: "CONFLICT",
        message:
          "This draft was already confirmed with different details. Refresh your drafts to view the saved transaction.",
      });
    }
    throw mapped;
  }

  const parsed = parseConfirmationResult(data);
  if (!parsed) {
    throw new BackendError({
      code: "DRAFT_WRITE_FAILED",
      message: "Draft confirmation returned an incomplete server response.",
    });
  }

  return parsed;
}

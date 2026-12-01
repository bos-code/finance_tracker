import type {
  StatementOrder,
  StatementRowMatchStatus,
  TransactionType,
} from "@/contracts/backend";

import { toMinorUnits } from "../../utils/money.ts";
import { sha256HexString } from "./crypto-utils.ts";
import type { NormalizedStatementRow } from "./normalizer.ts";

export type ExistingLedgerTransaction = {
  account_id: string;
  amount: number;
  deleted_at?: string | null;
  fingerprint?: string | null;
  id: string;
  lifecycle?: string | null;
  note: string;
  transaction_date: string;
  type: TransactionType;
};

export type ReconcilableRowInput = Pick<
  NormalizedStatementRow,
  | "amount"
  | "amountMinor"
  | "balance"
  | "balanceMinor"
  | "currencyCode"
  | "dateAmbiguous"
  | "narration"
  | "normalizedMerchant"
  | "rawDescription"
  | "rowIndex"
  | "transactionDate"
  | "type"
  | "validationFlags"
  | "valueDate"
>;

export type ReconciledStatementRow = ReconcilableRowInput & {
  fingerprint: string;
  matchConfidence: number;
  matchStatus: StatementRowMatchStatus;
  matchedTransactionId: string | null;
  occurrenceIndex: number;
};

export function normalizeNarrationForFingerprint(narration: string): string {
  return narration
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function computeRowFingerprint(params: {
  accountId: string;
  amountMinor: number;
  normalizedNarration: string;
  occurrenceIndex: number;
  transactionDate: string;
  type: TransactionType;
}): string {
  const canonical = [
    params.accountId,
    params.transactionDate,
    params.type,
    String(params.amountMinor),
    params.normalizedNarration,
    String(params.occurrenceIndex),
  ].join("|");
  return sha256HexString(canonical);
}

function daysBetweenIsoDates(a: string, b: string): number {
  const msA = Date.parse(`${a}T00:00:00Z`);
  const msB = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(msA) || !Number.isFinite(msB)) return Infinity;
  return Math.round(Math.abs(msA - msB) / 86_400_000);
}

function narrationSimilarity(a: string, b: string): number {
  const normA = normalizeNarrationForFingerprint(a);
  const normB = normalizeNarrationForFingerprint(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  if (normA.includes(normB) || normB.includes(normA)) return 0.9;

  const tokensA = new Set(normA.split(" ").filter((t) => t.length >= 3));
  const tokensB = new Set(normB.split(" ").filter((t) => t.length >= 3));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) overlap += 1;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  return union > 0 ? overlap / union : 0;
}

export function reconcileStatementRows(params: {
  accountId: string;
  currencyScale?: number;
  existingTransactions: readonly ExistingLedgerTransaction[];
  rows: readonly ReconcilableRowInput[];
  statementOrder: StatementOrder;
}): ReconciledStatementRow[] {
  const scale = params.currencyScale ?? 2;
  const activeExisting = params.existingTransactions.filter(
    (tx) =>
      tx.account_id === params.accountId &&
      (tx.deleted_at ?? null) === null &&
      tx.lifecycle !== "deleted",
  );

  const chronologicalOrder =
    params.statementOrder === "descending"
      ? params.rows.map((_, idx) => params.rows.length - 1 - idx)
      : params.rows.map((_, idx) => idx);

  const occurrenceCounters = new Map<string, number>();
  const fingerprints = new Array<string>(params.rows.length);
  const occurrences = new Array<number>(params.rows.length);

  for (const idx of chronologicalOrder) {
    const row = params.rows[idx];
    const normNarration = normalizeNarrationForFingerprint(row.narration);
    const key = `${row.transactionDate}|${row.type}|${row.amountMinor}|${normNarration}`;
    const occurrenceIndex = (occurrenceCounters.get(key) ?? 0) + 1;
    occurrenceCounters.set(key, occurrenceIndex);
    occurrences[idx] = occurrenceIndex;
    fingerprints[idx] = computeRowFingerprint({
      accountId: params.accountId,
      amountMinor: row.amountMinor,
      normalizedNarration: normNarration,
      occurrenceIndex,
      transactionDate: row.transactionDate,
      type: row.type,
    });
  }

  const consumedTxIds = new Set<string>();
  const results = new Array<ReconciledStatementRow>(params.rows.length);

  for (const idx of chronologicalOrder) {
    const row = params.rows[idx];
    const fingerprint = fingerprints[idx];
    const occurrenceIndex = occurrences[idx];

    // 1. Exact fingerprint match (handles overlapping periods & repeated same-day buys)
    const fpMatch = activeExisting.find(
      (tx) => !consumedTxIds.has(tx.id) && tx.fingerprint === fingerprint,
    );
    if (fpMatch) {
      consumedTxIds.add(fpMatch.id);
      const txAmountMinor = toMinorUnits(fpMatch.amount, scale);
      const isConsistent =
        fpMatch.type === row.type &&
        txAmountMinor === row.amountMinor &&
        fpMatch.transaction_date === row.transactionDate;

      results[idx] = {
        ...row,
        fingerprint,
        matchConfidence: isConsistent ? 1 : 0.85,
        matchStatus: isConsistent ? "matched" : "conflict",
        matchedTransactionId: fpMatch.id,
        occurrenceIndex,
      };
      continue;
    }

    // 2. Exact date + exact amount + exact type + strong narration match
    let bestExact: { sim: number; tx: ExistingLedgerTransaction } | null = null;
    for (const tx of activeExisting) {
      if (consumedTxIds.has(tx.id)) continue;
      if (tx.type !== row.type) continue;
      if (tx.transaction_date !== row.transactionDate) continue;
      if (toMinorUnits(tx.amount, scale) !== row.amountMinor) continue;
      const sim = Math.max(
        narrationSimilarity(tx.note, row.narration),
        narrationSimilarity(tx.note, row.normalizedMerchant),
      );
      if (sim >= 0.5 && (!bestExact || sim > bestExact.sim)) {
        bestExact = { sim, tx };
      }
    }

    if (bestExact) {
      consumedTxIds.add(bestExact.tx.id);
      results[idx] = {
        ...row,
        fingerprint,
        matchConfidence: Number(Math.max(0.85, bestExact.sim).toFixed(2)),
        matchStatus: "matched",
        matchedTransactionId: bestExact.tx.id,
        occurrenceIndex,
      };
      continue;
    }

    // 3. Probable match: exact type + exact amount within +-3 days (or same day weak note)
    let bestProbable: {
      dayDiff: number;
      score: number;
      tx: ExistingLedgerTransaction;
    } | null = null;
    for (const tx of activeExisting) {
      if (consumedTxIds.has(tx.id)) continue;
      if (tx.type !== row.type) continue;
      if (toMinorUnits(tx.amount, scale) !== row.amountMinor) continue;
      const dayDiff = daysBetweenIsoDates(tx.transaction_date, row.transactionDate);
      if (dayDiff > 3) continue;
      const sim = Math.max(
        narrationSimilarity(tx.note, row.narration),
        narrationSimilarity(tx.note, row.normalizedMerchant),
      );
      const score = (3 - dayDiff) * 0.1 + sim * 0.5 + 0.4;
      if (!bestProbable || score > bestProbable.score) {
        bestProbable = { dayDiff, score, tx };
      }
    }

    if (bestProbable) {
      consumedTxIds.add(bestProbable.tx.id);
      results[idx] = {
        ...row,
        fingerprint,
        matchConfidence: bestProbable.dayDiff === 0 ? 0.72 : 0.6,
        matchStatus: "probable_match",
        matchedTransactionId: bestProbable.tx.id,
        occurrenceIndex,
      };
      continue;
    }

    // 4. Unmatched new row
    results[idx] = {
      ...row,
      fingerprint,
      matchConfidence: 0,
      matchStatus: "new",
      matchedTransactionId: null,
      occurrenceIndex,
    };
  }

  return results;
}

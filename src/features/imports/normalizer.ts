import type {
  StatementBalanceCheckStatus,
  StatementOrder,
  TransactionType,
} from "@/contracts/backend";

import { fromMinorUnits, toMinorUnits } from "../../utils/money.ts";
import type { ExtractedStatementRow } from "./structured-parser.ts";

export type DateOrderPreference = "DMY" | "MDY";

export type ParsedStatementDate =
  | { isoDate: string; ok: true }
  | { ok: false; raw: string; reason: "ambiguous_date" | "invalid_date" };

export type ParsedStatementAmount =
  | {
      amount: number;
      isNegative: boolean;
      minorUnits: number;
      ok: true;
      polarityHint: "credit" | "debit" | null;
    }
  | { ok: false; raw: string; reason: "empty" | "invalid_amount" };

export type NormalizedStatementRow = {
  amount: number;
  amountMinor: number;
  balance: number | null;
  balanceMinor: number | null;
  creditMinor: number;
  currencyCode: string;
  dateAmbiguous: boolean;
  debitMinor: number;
  narration: string;
  normalizedMerchant: string;
  rawDescription: string;
  rowIndex: number;
  transactionDate: string;
  type: TransactionType;
  validationFlags: string[];
  valueDate: string | null;
};

export type BalanceMismatch = {
  actualBalanceMinor: number;
  deltaMinor: number;
  expectedBalanceMinor: number;
  rowIndex: number;
};

export type BalanceVerificationResult = {
  checkedTransitions: number;
  mismatches: BalanceMismatch[];
  order: StatementOrder;
  reason: string | null;
  status: StatementBalanceCheckStatus;
};

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function expandTwoDigitYear(yearNum: number): number {
  return yearNum < 100 ? (yearNum >= 80 ? 1900 + yearNum : 2000 + yearNum) : yearNum;
}

export function parseStatementDate(
  raw: string,
  options: { dateOrder?: DateOrderPreference } = {},
): ParsedStatementDate {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, raw, reason: "invalid_date" };
  }

  // ISO: YYYY-MM-DD or YYYY/MM/DD (optionally with timestamp)
  const isoMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(trimmed);
  if (isoMatch) {
    const year = Number.parseInt(isoMatch[1], 10);
    const month = Number.parseInt(isoMatch[2], 10);
    const day = Number.parseInt(isoMatch[3], 10);
    if (!isValidCalendarDate(year, month, day)) {
      return { ok: false, raw, reason: "invalid_date" };
    }
    return { isoDate: formatIsoDate(year, month, day), ok: true };
  }

  // Named month: DD-MMM-YYYY or DD MMM YYYY
  const namedMatch = /^(\d{1,2})[-\s/]+([A-Za-z]{3,9})[-\s/,]+(\d{2,4})(?:\s.*)?$/.exec(
    trimmed,
  );
  if (namedMatch) {
    const day = Number.parseInt(namedMatch[1], 10);
    const month = MONTH_MAP[namedMatch[2].toLowerCase()];
    const year = expandTwoDigitYear(Number.parseInt(namedMatch[3], 10));
    if (!month || !isValidCalendarDate(year, month, day)) {
      return { ok: false, raw, reason: "invalid_date" };
    }
    return { isoDate: formatIsoDate(year, month, day), ok: true };
  }

  // Numeric: AA/BB/YYYY or AA-BB-YYYY or AA.BB.YYYY
  const numericMatch = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:\s.*)?$/.exec(
    trimmed,
  );
  if (numericMatch) {
    const first = Number.parseInt(numericMatch[1], 10);
    const second = Number.parseInt(numericMatch[2], 10);
    const year = expandTwoDigitYear(Number.parseInt(numericMatch[3], 10));

    let day: number;
    let month: number;

    if (first > 12 && second <= 12) {
      if (options.dateOrder === "MDY") {
        return { ok: false, raw, reason: "invalid_date" };
      }
      day = first;
      month = second;
    } else if (second > 12 && first <= 12) {
      if (options.dateOrder === "DMY") {
        return { ok: false, raw, reason: "invalid_date" };
      }
      month = first;
      day = second;
    } else if (first === second && first <= 12) {
      day = first;
      month = second;
    } else if (options.dateOrder === "DMY") {
      day = first;
      month = second;
    } else if (options.dateOrder === "MDY") {
      month = first;
      day = second;
    } else {
      return { ok: false, raw, reason: "ambiguous_date" };
    }

    if (!isValidCalendarDate(year, month, day)) {
      return { ok: false, raw, reason: "invalid_date" };
    }
    return { isoDate: formatIsoDate(year, month, day), ok: true };
  }

  return { ok: false, raw, reason: "invalid_date" };
}

export function parseStatementAmount(
  raw: string | undefined,
  currencyScale = 2,
): ParsedStatementAmount {
  const initial = (raw ?? "").trim();
  if (!initial || initial === "-" || initial === "--" || /^nil$/i.test(initial)) {
    return { ok: false, raw: initial, reason: "empty" };
  }

  let working = initial;
  let polarityHint: "credit" | "debit" | null = null;
  let isNegative = false;

  // Parentheses indicate accounting negative / debit
  if (/^\((.*)\)$/.test(working)) {
    isNegative = true;
    polarityHint = "debit";
    working = working.slice(1, -1).trim();
  }

  if (/\b(?:dr|debit)\b$/i.test(working)) {
    polarityHint = "debit";
    working = working.replace(/\b(?:dr|debit)\b$/i, "").trim();
  } else if (/\b(?:cr|credit)\b$/i.test(working)) {
    polarityHint = "credit";
    working = working.replace(/\b(?:cr|credit)\b$/i, "").trim();
  }

  // Strip common currency symbols and ISO codes
  working = working
    .replace(/[₦$€£¥₩₫]/g, "")
    .replace(/\b(?:NGN|USD|EUR|GBP|JPY|KRW|VND)\b/gi, "")
    .trim();

  if (working.startsWith("-")) {
    isNegative = true;
    if (!polarityHint) polarityHint = "debit";
    working = working.slice(1).trim();
  } else if (working.startsWith("+")) {
    working = working.slice(1).trim();
  }

  const normalized = working.replace(/[\s,]+/g, "");
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) {
    return { ok: false, raw: initial, reason: "invalid_amount" };
  }

  const numeric = Number(normalized);
  if (!Number.isFinite(numeric)) {
    return { ok: false, raw: initial, reason: "invalid_amount" };
  }

  let minorUnits: number;
  try {
    minorUnits = toMinorUnits(numeric, currencyScale);
  } catch {
    return { ok: false, raw: initial, reason: "invalid_amount" };
  }

  return {
    amount: fromMinorUnits(minorUnits, currencyScale),
    isNegative,
    minorUnits,
    ok: true,
    polarityHint,
  };
}

export function normalizeMerchantName(description: string): string {
  return description
    .toLowerCase()
    .replace(
      /\b(?:pos|nip|trf|transfer|web|atm|ussd|purchase|payment|pmt|pymt|chg|charge|from|to|via|ref)\b/g,
      " ",
    )
    .replace(/\b\d{6,}\b/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export type BalanceRowInput = {
  balanceMinor: number | null;
  creditMinor: number;
  debitMinor: number;
  rowIndex: number;
  transactionDate: string;
};

function evaluateOrderTransitions(
  rows: readonly BalanceRowInput[],
  order: "ascending" | "descending",
): { checkedTransitions: number; mismatches: BalanceMismatch[] } {
  const mismatches: BalanceMismatch[] = [];
  let checkedTransitions = 0;

  if (order === "ascending") {
    for (let i = 1; i < rows.length; i += 1) {
      const prev = rows[i - 1];
      const curr = rows[i];
      if (prev.balanceMinor === null || curr.balanceMinor === null) continue;
      checkedTransitions += 1;
      const expected = prev.balanceMinor + curr.creditMinor - curr.debitMinor;
      if (expected !== curr.balanceMinor) {
        mismatches.push({
          actualBalanceMinor: curr.balanceMinor,
          deltaMinor: curr.balanceMinor - expected,
          expectedBalanceMinor: expected,
          rowIndex: curr.rowIndex,
        });
      }
    }
  } else {
    for (let i = 0; i < rows.length - 1; i += 1) {
      const newer = rows[i];
      const older = rows[i + 1];
      if (newer.balanceMinor === null || older.balanceMinor === null) continue;
      checkedTransitions += 1;
      const expected = older.balanceMinor + newer.creditMinor - newer.debitMinor;
      if (expected !== newer.balanceMinor) {
        mismatches.push({
          actualBalanceMinor: newer.balanceMinor,
          deltaMinor: newer.balanceMinor - expected,
          expectedBalanceMinor: expected,
          rowIndex: newer.rowIndex,
        });
      }
    }
  }

  return { checkedTransitions, mismatches };
}

function detectDateOrder(rows: readonly BalanceRowInput[]): StatementOrder {
  if (rows.length < 2) return "unknown";
  let ascBreaks = 0;
  let descBreaks = 0;
  let comparisons = 0;
  for (let i = 1; i < rows.length; i += 1) {
    const prev = rows[i - 1].transactionDate;
    const curr = rows[i].transactionDate;
    if (!prev || !curr || prev === curr) continue;
    comparisons += 1;
    if (curr < prev) ascBreaks += 1;
    if (curr > prev) descBreaks += 1;
  }
  if (comparisons === 0) return "unknown";
  if (ascBreaks === 0 && descBreaks > 0) return "ascending";
  if (descBreaks === 0 && ascBreaks > 0) return "descending";
  return "unknown";
}

export function verifyRunningBalances(
  rows: readonly BalanceRowInput[],
  options: { openingBalanceMinor?: number | null } = {},
): BalanceVerificationResult {
  if (rows.length === 0) {
    return {
      checkedTransitions: 0,
      mismatches: [],
      order: "unknown",
      reason: "no_rows",
      status: "incomplete",
    };
  }

  const rowsWithBalance = rows.filter((r) => r.balanceMinor !== null);
  const missingAnyBalance = rowsWithBalance.length < rows.length;

  if (rows.length === 1 && options.openingBalanceMinor != null && rows[0].balanceMinor !== null) {
    const row = rows[0];
    const actualBalance = row.balanceMinor;
    if (actualBalance === null) {
      return {
        checkedTransitions: 0,
        mismatches: [],
        order: "unknown",
        reason: "insufficient_balance_rows",
        status: "incomplete",
      };
    }
    const expected = options.openingBalanceMinor + row.creditMinor - row.debitMinor;
    if (expected !== actualBalance) {
      return {
        checkedTransitions: 1,
        mismatches: [
          {
            actualBalanceMinor: actualBalance,
            deltaMinor: actualBalance - expected,
            expectedBalanceMinor: expected,
            rowIndex: row.rowIndex,
          },
        ],
        order: "ascending",
        reason: "running_balance_mismatch",
        status: "failed",
      };
    }
    return {
      checkedTransitions: 1,
      mismatches: [],
      order: "ascending",
      reason: null,
      status: "verified",
    };
  }

  if (rowsWithBalance.length < 2) {
    return {
      checkedTransitions: 0,
      mismatches: [],
      order: detectDateOrder(rows),
      reason: "insufficient_balance_rows",
      status: "incomplete",
    };
  }

  const dateOrder = detectDateOrder(rows);
  const ascEval = evaluateOrderTransitions(rows, "ascending");
  const descEval = evaluateOrderTransitions(rows, "descending");

  let chosenOrder: "ascending" | "descending";
  if (dateOrder === "ascending") {
    chosenOrder = "ascending";
  } else if (dateOrder === "descending") {
    chosenOrder = "descending";
  } else if (descEval.mismatches.length < ascEval.mismatches.length) {
    chosenOrder = "descending";
  } else {
    chosenOrder = "ascending";
  }

  const evaluation = chosenOrder === "ascending" ? ascEval : descEval;

  if (evaluation.mismatches.length > 0) {
    return {
      checkedTransitions: evaluation.checkedTransitions,
      mismatches: evaluation.mismatches,
      order: chosenOrder,
      reason: "running_balance_mismatch",
      status: "failed",
    };
  }

  if (missingAnyBalance || evaluation.checkedTransitions === 0) {
    return {
      checkedTransitions: evaluation.checkedTransitions,
      mismatches: [],
      order: chosenOrder,
      reason: "missing_intermediate_balances",
      status: "incomplete",
    };
  }

  return {
    checkedTransitions: evaluation.checkedTransitions,
    mismatches: [],
    order: chosenOrder,
    reason: null,
    status: "verified",
  };
}

export function normalizeStatementRows(
  extractedRows: readonly ExtractedStatementRow[],
  options: {
    currencyCode: string;
    currencyScale?: number;
    dateOrder?: DateOrderPreference;
    openingBalanceMinor?: number | null;
  },
): {
  balanceCheck: BalanceVerificationResult;
  invalidRows: { flags: string[]; raw: ExtractedStatementRow }[];
  requiresDateOrderConfirmation: boolean;
  rows: NormalizedStatementRow[];
  statementOrder: StatementOrder;
} {
  const scale = options.currencyScale ?? 2;
  const rows: NormalizedStatementRow[] = [];
  const invalidRows: { flags: string[]; raw: ExtractedStatementRow }[] = [];
  let requiresDateOrderConfirmation = false;

  for (const raw of extractedRows) {
    const flags: string[] = [];
    if (raw.formulaNeutralized) flags.push("formula_neutralized");

    const parsedDate = parseStatementDate(raw.date, {
      dateOrder: options.dateOrder,
    });
    if (!parsedDate.ok) {
      if (parsedDate.reason === "ambiguous_date") {
        requiresDateOrderConfirmation = true;
      }
      flags.push(parsedDate.reason);
      invalidRows.push({ flags, raw });
      continue;
    }

    let valueDate: string | null = null;
    if (raw.valueDate) {
      const parsedVal = parseStatementDate(raw.valueDate, {
        dateOrder: options.dateOrder,
      });
      if (parsedVal.ok) {
        valueDate = parsedVal.isoDate;
      } else {
        flags.push(`value_date_${parsedVal.reason}`);
      }
    }

    const parsedDebit = parseStatementAmount(raw.debit, scale);
    const parsedCredit = parseStatementAmount(raw.credit, scale);
    const parsedAmount = parseStatementAmount(raw.amount, scale);
    const parsedBalance = parseStatementAmount(raw.balance, scale);

    let type: TransactionType;
    let amountMinor = 0;
    let debitMinor = 0;
    let creditMinor = 0;

    const hasDebitCol = raw.debit !== undefined && parsedDebit.ok && parsedDebit.minorUnits > 0;
    const hasCreditCol = raw.credit !== undefined && parsedCredit.ok && parsedCredit.minorUnits > 0;

    if (hasDebitCol && hasCreditCol) {
      flags.push("dual_debit_credit");
      invalidRows.push({ flags, raw });
      continue;
    } else if (hasDebitCol && parsedDebit.ok) {
      type = "Expenditure";
      amountMinor = parsedDebit.minorUnits;
      debitMinor = parsedDebit.minorUnits;
    } else if (hasCreditCol && parsedCredit.ok) {
      type = "Revenue";
      amountMinor = parsedCredit.minorUnits;
      creditMinor = parsedCredit.minorUnits;
    } else if (parsedAmount.ok && parsedAmount.minorUnits > 0) {
      const dir = (raw.direction ?? "").trim().toLowerCase();
      if (dir === "cr" || dir === "credit" || dir === "inflow") {
        type = "Revenue";
      } else if (dir === "dr" || dir === "debit" || dir === "outflow") {
        type = "Expenditure";
      } else if (parsedAmount.polarityHint === "debit" || parsedAmount.isNegative) {
        type = "Expenditure";
      } else {
        type = "Revenue";
      }
      amountMinor = parsedAmount.minorUnits;
      if (type === "Expenditure") debitMinor = amountMinor;
      else creditMinor = amountMinor;
    } else {
      flags.push("missing_or_zero_amount");
      invalidRows.push({ flags, raw });
      continue;
    }

    let balanceMinor: number | null = null;
    let balance: number | null = null;
    if (parsedBalance.ok) {
      balanceMinor = parsedBalance.isNegative
        ? -parsedBalance.minorUnits
        : parsedBalance.minorUnits;
      balance = fromMinorUnits(balanceMinor, scale);
    } else if (raw.balance && parsedBalance.reason === "invalid_amount") {
      flags.push("invalid_balance_format");
    }

    const narration = raw.description.trim() || "Bank statement transaction";
    const normalizedMerchant = normalizeMerchantName(narration) || narration.toLowerCase();

    rows.push({
      amount: fromMinorUnits(amountMinor, scale),
      amountMinor,
      balance,
      balanceMinor,
      creditMinor,
      currencyCode: options.currencyCode,
      dateAmbiguous: false,
      debitMinor,
      narration: narration.slice(0, 500),
      normalizedMerchant: normalizedMerchant.slice(0, 200),
      rawDescription: raw.rawDescription.slice(0, 2000),
      rowIndex: raw.rowIndex,
      transactionDate: parsedDate.isoDate,
      type,
      validationFlags: flags,
      valueDate,
    });
  }

  const balanceCheck = verifyRunningBalances(rows, {
    openingBalanceMinor: options.openingBalanceMinor,
  });

  return {
    balanceCheck,
    invalidRows,
    requiresDateOrderConfirmation,
    rows,
    statementOrder: balanceCheck.order,
  };
}

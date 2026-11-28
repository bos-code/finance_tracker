export function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function isStrongPassword(value: string) {
  return value.trim().length >= 8;
}

/** Maximum amount supported by Postgres numeric(12, 2) ledger and goal columns. */
export const MAX_MONETARY_AMOUNT = 9_999_999_999.99;

export type AmountValidationOptions = {
  allowZero?: boolean;
  maxAmount?: number;
};

export type AmountValidationResult =
  | { ok: true; value: number }
  | {
      ok: false;
      reason:
        | "empty"
        | "invalid_format"
        | "too_many_decimals"
        | "non_positive"
        | "too_large";
      message: string;
    };

/**
 * Strictly validates and parses a monetary amount string.
 * Rejects scientific notation, Infinity/NaN, >2 decimal places, non-positive
 * values (unless allowZero is true), and values exceeding numeric(12, 2).
 */
export function parseAmountInput(
  rawValue: string,
  options: AmountValidationOptions = {},
): AmountValidationResult {
  const { allowZero = false, maxAmount = MAX_MONETARY_AMOUNT } = options;
  const trimmed = rawValue.trim();

  if (!trimmed) {
    if (allowZero) return { ok: true, value: 0 };
    return {
      ok: false,
      reason: "empty",
      message: "Enter an amount greater than zero.",
    };
  }

  if (!/^(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)$/.test(trimmed)) {
    return {
      ok: false,
      reason: "invalid_format",
      message: "Enter a valid number using digits and at most one decimal point.",
    };
  }

  const normalized = trimmed.replaceAll(",", "");
  const dotIndex = normalized.indexOf(".");
  if (dotIndex !== -1 && normalized.length - dotIndex - 1 > 2) {
    return {
      ok: false,
      reason: "too_many_decimals",
      message: "Enter an amount with at most 2 decimal places.",
    };
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    return {
      ok: false,
      reason: "invalid_format",
      message: "Enter a valid finite amount.",
    };
  }

  if (allowZero ? parsed < 0 : parsed <= 0) {
    return {
      ok: false,
      reason: "non_positive",
      message: allowZero
        ? "Amount cannot be negative."
        : "Enter an amount greater than zero.",
    };
  }

  if (parsed > maxAmount) {
    return {
      ok: false,
      reason: "too_large",
      message: "Amount exceeds the maximum supported value.",
    };
  }

  return { ok: true, value: parsed };
}

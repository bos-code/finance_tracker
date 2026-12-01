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

export const MAX_EXCHANGE_RATE = 1_000_000_000;

export type ExchangeRateValidationResult =
  | { ok: true; value: number }
  | {
      ok: false;
      reason:
        | "missing"
        | "invalid_format"
        | "non_positive"
        | "identity_rate_for_cross_currency"
        | "too_large";
      message: string;
    };

/**
 * Validates an exchange rate for same-currency or cross-currency transactions.
 * Rejects missing, non-positive, malformed, or identity (1) rates whenever
 * currencyCode differs from baseCurrencyCode.
 */
export function validateExchangeRate(params: {
  baseCurrencyCode: string;
  currencyCode: string;
  exchangeRate?: number | string | null;
}): ExchangeRateValidationResult {
  const currency = params.currencyCode.trim().toUpperCase();
  const base = params.baseCurrencyCode.trim().toUpperCase();

  if (!currency || !base || currency === base) {
    return { ok: true, value: 1 };
  }

  const raw = params.exchangeRate;
  if (
    raw === null ||
    raw === undefined ||
    (typeof raw === "string" && raw.trim() === "")
  ) {
    return {
      ok: false,
      reason: "missing",
      message: `Enter the ${currency} to ${base} exchange rate.`,
    };
  }

  let parsed: number;
  if (typeof raw === "number") {
    parsed = raw;
  } else {
    const trimmed = raw.trim();
    if (!/^(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)$/.test(trimmed)) {
      return {
        ok: false,
        reason: "invalid_format",
        message: "Enter a valid numeric exchange rate.",
      };
    }
    const normalized = trimmed.replaceAll(",", "");
    const dotIndex = normalized.indexOf(".");
    if (dotIndex !== -1 && normalized.length - dotIndex - 1 > 8) {
      return {
        ok: false,
        reason: "invalid_format",
        message: "Enter an exchange rate with at most 8 decimal places.",
      };
    }
    parsed = Number(normalized);
  }

  if (!Number.isFinite(parsed)) {
    return {
      ok: false,
      reason: "invalid_format",
      message: "Enter a valid finite exchange rate.",
    };
  }

  if (parsed <= 0) {
    return {
      ok: false,
      reason: "non_positive",
      message: "Exchange rate must be greater than zero.",
    };
  }

  const normalizedRate = Number(parsed.toFixed(8));
  if (normalizedRate === 1) {
    return {
      ok: false,
      reason: "identity_rate_for_cross_currency",
      message: `Enter a manual ${currency} to ${base} exchange rate other than 1.`,
    };
  }

  if (normalizedRate > MAX_EXCHANGE_RATE) {
    return {
      ok: false,
      reason: "too_large",
      message: "Exchange rate exceeds the maximum supported value.",
    };
  }

  return { ok: true, value: normalizedRate };
}

export type DisplayCurrency = {
  code: string;
  symbol: string;
};

const RATE_DECIMAL_SCALE = 10;

function parseDecimalToScaledBigInt(value: number, scale: number): bigint {
  if (!Number.isFinite(value)) {
    throw new RangeError("Monetary value must be a finite number.");
  }
  if (!Number.isInteger(scale) || scale < 0) {
    throw new RangeError("Decimal scale must be a non-negative integer.");
  }

  if (value === 0) return 0n;

  const sign = value < 0 ? -1n : 1n;
  const raw = Math.abs(value).toString().toLowerCase();
  const [mantissa, expPart] = raw.split("e");
  const exponent = expPart ? Number.parseInt(expPart, 10) : 0;
  const [intPart = "0", fracPart = ""] = mantissa.split(".");
  const rawDigits = `${intPart}${fracPart}`;
  if (!/[1-9]/.test(rawDigits)) return 0n;

  const decimalPos = intPart.length + exponent + scale;
  let shifted: bigint;

  if (decimalPos >= rawDigits.length) {
    shifted = BigInt(rawDigits + "0".repeat(decimalPos - rawDigits.length));
  } else if (decimalPos <= 0) {
    const firstDiscarded = decimalPos === 0 ? rawDigits[0] : "0";
    shifted = firstDiscarded >= "5" ? 1n : 0n;
  } else {
    const wholeDigits = rawDigits.slice(0, decimalPos) || "0";
    const nextDigit = rawDigits[decimalPos] ?? "0";
    shifted = BigInt(wholeDigits) + (nextDigit >= "5" ? 1n : 0n);
  }

  return shifted === 0n ? 0n : sign * shifted;
}

/** Converts a decimal amount into integer minor units with half-away-from-zero rounding. */
export function toMinorUnits(amount: number, scale = 2): number {
  const scaled = parseDecimalToScaledBigInt(amount, scale);
  const result = Number(scaled);
  if (!Number.isSafeInteger(result)) {
    throw new RangeError("Monetary amount exceeds safe integer minor-unit precision.");
  }
  return result === 0 ? 0 : result;
}

/** Converts integer minor units back into a decimal amount. */
export function fromMinorUnits(minorUnits: number, scale = 2): number {
  if (!Number.isFinite(minorUnits)) {
    throw new RangeError("Minor units must be a finite number.");
  }
  if (!Number.isInteger(scale) || scale < 0) {
    throw new RangeError("Decimal scale must be a non-negative integer.");
  }

  const rounded = Math.round(minorUnits);
  if (rounded === 0) return 0;
  const factor = 10 ** scale;
  return Number((rounded / factor).toFixed(scale));
}

/** Sums decimal amounts in integer minor units without floating-point drift. */
export function sumMinorUnits(
  amounts: readonly number[],
  scale = 2,
): number {
  let totalMinor = 0;
  for (const amount of amounts) {
    totalMinor += toMinorUnits(amount, scale);
  }
  return totalMinor === 0 ? 0 : totalMinor;
}

/** Sums decimal amounts exactly via minor-unit integer accumulation. */
export function sumAmountsExact(
  amounts: readonly number[],
  scale = 2,
): number {
  return fromMinorUnits(sumMinorUnits(amounts, scale), scale);
}

/** Subtracts two decimal amounts exactly via minor-unit integer arithmetic. */
export function subtractAmountsExact(
  minuend: number,
  subtrahend: number,
  scale = 2,
): number {
  return fromMinorUnits(
    toMinorUnits(minuend, scale) - toMinorUnits(subtrahend, scale),
    scale,
  );
}

/** Multiplies a monetary amount by a positive exchange rate using exact BigInt scaling. */
export function multiplyByExchangeRate(
  amount: number,
  exchangeRate: number,
  scale = 2,
): number {
  if (!Number.isFinite(exchangeRate) || exchangeRate < 0) {
    throw new RangeError("Exchange rate must be a non-negative finite number.");
  }

  const amountMinor = parseDecimalToScaledBigInt(amount, scale);
  const rateScaled = parseDecimalToScaledBigInt(
    exchangeRate,
    RATE_DECIMAL_SCALE,
  );
  const product = amountMinor * rateScaled;
  const divisor = 10n ** BigInt(RATE_DECIMAL_SCALE);
  const sign = product < 0n ? -1n : 1n;
  const absProduct = product < 0n ? -product : product;
  const quotient = absProduct / divisor;
  const remainder = absProduct % divisor;
  const rounded = quotient + (remainder * 2n >= divisor ? 1n : 0n);
  const minor = Number(sign * rounded);

  if (!Number.isSafeInteger(minor)) {
    throw new RangeError("Converted monetary amount exceeds safe integer precision.");
  }
  return fromMinorUnits(minor === 0 ? 0 : minor, scale);
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  EUR: "€",
  GBP: "£",
  JPY: "¥",
  KRW: "₩",
  NGN: "₦",
  USD: "$",
  VND: "₫",
};

export function displayCurrencyForCode(code: string): DisplayCurrency {
  return { code, symbol: CURRENCY_SYMBOLS[code] ?? `${code} ` };
}

const formatterCache = new Map<string, Intl.NumberFormat>();

function formatterFor(currency: DisplayCurrency, hasFraction: boolean) {
  const cacheKey = `${currency.code}:${hasFraction ? "fraction" : "whole"}`;
  const cached = formatterCache.get(cacheKey);
  if (cached) return cached;

  const formatter = new Intl.NumberFormat("en-US", {
    currency: currency.code,
    currencyDisplay: "narrowSymbol",
    maximumFractionDigits: 2,
    minimumFractionDigits: hasFraction ? 2 : 0,
    style: "currency",
  });
  formatterCache.set(cacheKey, formatter);
  return formatter;
}

export function formatMoney(value: number, currency: DisplayCurrency) {
  try {
    return formatterFor(currency, value % 1 !== 0).format(value);
  } catch {
    const sign = value < 0 ? "−" : "";
    return `${sign}${currency.symbol}${Math.abs(value).toLocaleString("en-US", {
      maximumFractionDigits: 2,
    })}`;
  }
}

export function formatCompactMoney(value: number, currency: DisplayCurrency) {
  const absolute = Math.abs(value);
  if (absolute < 1_000) return formatMoney(value, currency);

  const divisor = absolute >= 1_000_000 ? 1_000_000 : 1_000;
  const suffix = divisor === 1_000_000 ? "m" : "k";
  const compact = absolute / divisor;
  const sign = value < 0 ? "−" : "";
  return `${sign}${currency.symbol}${compact.toFixed(compact >= 10 ? 0 : 1)}${suffix}`;
}

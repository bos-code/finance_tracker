import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_MONETARY_AMOUNT,
  parseAmountInput,
} from "../../src/utils/validators.ts";

test("parseAmountInput accepts standard and comma-grouped positive amounts", () => {
  assert.deepEqual(parseAmountInput("1,000.50"), { ok: true, value: 1000.5 });
  assert.deepEqual(parseAmountInput(" 250 "), { ok: true, value: 250 });
  assert.deepEqual(parseAmountInput("0.50"), { ok: true, value: 0.5 });
  assert.deepEqual(parseAmountInput(".50"), { ok: true, value: 0.5 });
  assert.deepEqual(parseAmountInput("9,999,999,999.99"), {
    ok: true,
    value: MAX_MONETARY_AMOUNT,
  });
});

test("parseAmountInput rejects scientific notation, Infinity, NaN, and text", () => {
  for (const bad of [
    "1e5",
    "1E5",
    "1e+2",
    "Infinity",
    "-Infinity",
    "NaN",
    "abc",
    "12abc",
    "12.34.56",
    "1,,000",
    "-10",
    "+10",
    "100.",
    ".",
  ]) {
    const result = parseAmountInput(bad);
    assert.equal(result.ok, false, `Expected ${bad} to be rejected`);
    assert.equal(result.reason, "invalid_format");
  }
});

test("parseAmountInput rejects more than 2 decimal places", () => {
  const result = parseAmountInput("10.123");
  assert.equal(result.ok, false);
  assert.equal(result.reason, "too_many_decimals");
});

test("parseAmountInput rejects empty, zero, and oversized values by default", () => {
  assert.deepEqual(parseAmountInput("").ok, false);
  assert.equal(parseAmountInput("").reason, "empty");

  assert.equal(parseAmountInput("0").ok, false);
  assert.equal(parseAmountInput("0").reason, "non_positive");

  assert.equal(parseAmountInput("10000000000").ok, false);
  assert.equal(parseAmountInput("10000000000").reason, "too_large");

  assert.equal(parseAmountInput("999999999999999").ok, false);
  assert.equal(parseAmountInput("999999999999999").reason, "too_large");
});

test("parseAmountInput supports allowZero for optional balances while still rejecting invalid text", () => {
  assert.deepEqual(parseAmountInput("", { allowZero: true }), {
    ok: true,
    value: 0,
  });
  assert.deepEqual(parseAmountInput("0", { allowZero: true }), {
    ok: true,
    value: 0,
  });
  assert.equal(parseAmountInput("abc", { allowZero: true }).ok, false);
  assert.equal(parseAmountInput("1e5", { allowZero: true }).ok, false);
  assert.equal(parseAmountInput("10.123", { allowZero: true }).ok, false);
});

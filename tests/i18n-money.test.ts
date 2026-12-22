import test from "node:test";
import assert from "node:assert/strict";
import { formatMoney } from "../lib/money.ts";

test("formats money as space-grouped integers with a space before the currency symbol", () => {
  assert.equal(formatMoney(3890000, "kzt"), "38 900 ₸");
  assert.equal(formatMoney(3890000, "KZT"), "38 900 ₸");
  assert.equal(formatMoney(123456789, "usd"), "1 234 567 $");
  assert.equal(formatMoney(100000000, "JPY"), "1 000 000 ¥");
  assert.equal(formatMoney(-500, "eur"), "-5 €");
  assert.equal(formatMoney(129900, "rub"), "1 299 ₽");
  assert.equal(formatMoney(2210000, "rub"), "22 100 ₽");
  assert.equal(formatMoney(99, null), "0");
  assert.equal(formatMoney(1000, undefined), "10");
  assert.equal(formatMoney(129900, "xyz"), "1 299 XYZ");
});

test("keeps the currency symbol on a zero total", () => {
  assert.equal(formatMoney(0, "kzt"), "0 ₸");
  assert.equal(formatMoney(0, "usd"), "0 $");
  assert.equal(formatMoney(0, null), "0");
});

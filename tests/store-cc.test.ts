import "./register-test-resolver.mjs";
import test from "node:test";
import assert from "node:assert/strict";

import { steamStoreCurrencyCode } from "../lib/store-cc.ts";

test("maps the supported Steam store regions to their currency codes", () => {
  assert.equal(steamStoreCurrencyCode("us"), "USD");
  assert.equal(steamStoreCurrencyCode("ua"), "UAH");
  assert.equal(steamStoreCurrencyCode("ru"), "RUB");
  assert.equal(steamStoreCurrencyCode("kz"), "KZT");
  assert.equal(steamStoreCurrencyCode("KZ"), "KZT");
  assert.equal(steamStoreCurrencyCode(" us "), "USD");
});

test("leaves unsupported or missing store regions without a currency", () => {
  assert.equal(steamStoreCurrencyCode("de"), undefined);
  assert.equal(steamStoreCurrencyCode("by"), undefined);
  assert.equal(steamStoreCurrencyCode("xyz1"), undefined);
  assert.equal(steamStoreCurrencyCode(""), undefined);
  assert.equal(steamStoreCurrencyCode(null), undefined);
  assert.equal(steamStoreCurrencyCode(undefined), undefined);
});
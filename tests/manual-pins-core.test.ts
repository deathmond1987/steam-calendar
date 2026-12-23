import "./register-test-resolver.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildManualPinGame,
  manualPinEntryFromDetails,
  mergeManualPins,
  parseManualPinInput,
} from "../lib/manual-pins-core.ts";
import type { UpcomingGame } from "../lib/types.ts";

const TODAY = "2026-06-15";

function game(overrides: Partial<UpcomingGame> & { appid: number }): UpcomingGame {
  return {
    name: `Game ${overrides.appid}`,
    sources: ["library"],
    releaseDate: null,
    dateSource: "unknown",
    steamUrl: `https://store.steampowered.com/app/${overrides.appid}/`,
    ...overrides,
  };
}

test("parseManualPinInput accepts a bare app id", () => {
  assert.equal(parseManualPinInput("5857750"), 5857750);
  assert.equal(parseManualPinInput("  730  "), 730);
  assert.equal(parseManualPinInput("1"), 1);
});

test("parseManualPinInput accepts Steam store app URLs", () => {
  assert.equal(
    parseManualPinInput("https://store.steampowered.com/app/5857750/Resident_Evil_Requiem_Echoes_of_Spencer/"),
    5857750
  );
  assert.equal(parseManualPinInput("http://store.steampowered.com/app/730/"), 730);
  assert.equal(parseManualPinInput("store.steampowered.com/app/730"), 730);
  assert.equal(parseManualPinInput("https://store.steampowered.com/app/730"), 730);
  assert.equal(parseManualPinInput("https://store.steampowered.com/app/730/?cc=ru&utm_source=x"), 730);
});

test("parseManualPinInput rejects anything that is not an app id or store app URL", () => {
  assert.equal(parseManualPinInput(""), undefined);
  assert.equal(parseManualPinInput("   "), undefined);
  assert.equal(parseManualPinInput("abc"), undefined);
  assert.equal(parseManualPinInput("0"), undefined);
  assert.equal(parseManualPinInput("-5"), undefined);
  assert.equal(parseManualPinInput("12.5"), undefined);
  assert.equal(parseManualPinInput("5857750abc"), undefined);
  assert.equal(parseManualPinInput("99999999999999999999"), undefined);
  assert.equal(parseManualPinInput("https://example.com/app/5"), undefined);
  assert.equal(parseManualPinInput("https://store.steampowered.com/sub/730"), undefined);
  assert.equal(parseManualPinInput("https://store.steampowered.com/developer/valve"), undefined);
  assert.equal(parseManualPinInput(null), undefined);
  assert.equal(parseManualPinInput(42), undefined);
  assert.equal(parseManualPinInput({}), undefined);
});

test("buildManualPinGame returns null without details", () => {
  assert.equal(buildManualPinGame(5857750, null), null);
});

test("buildManualPinGame builds a full DLC card from appdetails", () => {
  const card = buildManualPinGame(5857750, {
    name: "Resident Evil Requiem - Echoes of Spencer",
    type: "dlc",
    header_image: "https://example.invalid/dlc.jpg",
    release_date: { date: "Mar 18, 2027", coming_soon: true },
    price_overview: { currency: "kzt", initial: 399900, final: 399900, discount_percent: 0 },
    developer: ["Capcom"],
    publisher: ["Capcom"],
    genres: [{ description: "Action" }],
    is_free: false,
    fullgame: { appid: "3764200", name: "Resident Evil Requiem" },
  });
  assert.ok(card);
  assert.equal(card.appid, 5857750);
  assert.equal(card.name, "Resident Evil Requiem - Echoes of Spencer");
  assert.equal(card.headerImage, "https://example.invalid/dlc.jpg");
  assert.deepEqual(card.sources, ["library"]);
  assert.equal(card.steamType, "dlc");
  assert.equal(card.releaseDate, "2027-03-18");
  assert.equal(card.releaseYear, 2027);
  assert.equal(card.dateSource, "steam");
  assert.equal(card.steamUrl, "https://store.steampowered.com/app/5857750/");
  assert.equal(card.releaseTs, undefined);
  assert.equal(card.isFree, false);
  assert.equal(card.developer, "Capcom");
  assert.equal(card.publisher, "Capcom");
  assert.deepEqual(card.genres, ["Action"]);
  assert.deepEqual(card.fullgame, { appid: 3764200, name: "Resident Evil Requiem" });
  assert.equal(card.price?.final, 399900);
});

test("buildManualPinGame parses localized Steam date text", () => {
  const card = buildManualPinGame(123, {
    name: "Localized",
    release_date: { date: "18 марта 2027", coming_soon: true },
  });
  assert.ok(card);
  assert.equal(card.releaseDate, "2027-03-18");
  assert.equal(card.dateSource, "steam");
});

test("buildManualPinGame keeps year-only dates in the year section", () => {
  const card = buildManualPinGame(123, {
    name: "YearOnly",
    release_date: { date: "2027", coming_soon: true },
  });
  assert.ok(card);
  assert.equal(card.releaseDate, null);
  assert.equal(card.releaseYear, 2027);
  assert.equal(card.dateSource, "steamYear");
});

test("buildManualPinGame demotes a coming-soon placeholder year-end date", () => {
  const card = buildManualPinGame(123, {
    name: "Placeholder",
    release_date: { date: "2027-12-31", coming_soon: true },
  });
  assert.ok(card);
  assert.equal(card.releaseDate, null);
  assert.equal(card.releaseYear, 2027);
  assert.equal(card.dateSource, "steamYear");
});

test("buildManualPinGame keeps unknown dates for the TBD section", () => {
  const tba = buildManualPinGame(123, {
    name: "TBA",
    release_date: { date: "TBA", coming_soon: true },
  });
  assert.ok(tba);
  assert.equal(tba.releaseDate, null);
  assert.equal(tba.releaseYear, undefined);
  assert.equal(tba.dateSource, "unknown");

  const noDate = buildManualPinGame(124, { name: "NoDate" });
  assert.ok(noDate);
  assert.equal(noDate.dateSource, "unknown");
});

test("buildManualPinGame falls back to a placeholder name", () => {
  const card = buildManualPinGame(123, { type: "game" });
  assert.ok(card);
  assert.equal(card.name, "Steam App 123");
});

test("mergeManualPins returns a copy when there are no pins", () => {
  const games = [game({ appid: 100 })];
  const merged = mergeManualPins(games, [], TODAY);
  assert.notEqual(merged, games);
  assert.equal(merged.length, 1);
  assert.equal(merged[0], games[0]);
});

test("mergeManualPins never duplicates an app already in the calendar", () => {
  const existing = game({ appid: 100, name: "Pipeline version" });
  const pin = game({ appid: 100, name: "Pinned version" });
  const merged = mergeManualPins([existing], [pin], TODAY);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, "Pipeline version");
});

test("mergeManualPins appends new pins", () => {
  const merged = mergeManualPins(
    [game({ appid: 100 })],
    [game({ appid: 200 }), game({ appid: 300 })],
    TODAY
  );
  assert.deepEqual(
    merged.map((g) => g.appid),
    [100, 200, 300]
  );
});

test("mergeManualPins dedupes repeated pins", () => {
  const pin = game({ appid: 200 });
  const merged = mergeManualPins([], [pin, { ...pin }], TODAY);
  assert.equal(merged.length, 1);
});

test("mergeManualPins drops pins whose release already happened", () => {
  const merged = mergeManualPins(
    [],
    [
      game({ appid: 200, releaseDate: "2020-01-01", dateSource: "steam" }),
      game({ appid: 201, releaseDate: TODAY, dateSource: "steam" }),
      game({ appid: 202, releaseDate: "2027-01-01", dateSource: "steam" }),
    ],
    TODAY
  );
  assert.deepEqual(
    merged.map((g) => g.appid),
    [201, 202]
  );
});

test("mergeManualPins drops past year-only pins and keeps future ones", () => {
  const merged = mergeManualPins(
    [],
    [
      game({ appid: 200, releaseYear: 2025, dateSource: "steamYear" }),
      game({ appid: 201, releaseYear: 2026, dateSource: "steamYear" }),
      game({ appid: 202, releaseYear: 2027, dateSource: "steamYear" }),
    ],
    TODAY
  );
  assert.deepEqual(
    merged.map((g) => g.appid),
    [201, 202]
  );
});

test("mergeManualPins keeps pins without a known date", () => {
  const merged = mergeManualPins([], [game({ appid: 200, dateSource: "unknown" })], TODAY);
  assert.equal(merged.length, 1);
});

test("manualPinEntryFromDetails summarizes an entry for the management list", () => {
  const entry = manualPinEntryFromDetails(
    { appid: 5857750, createdAt: 1234 },
    {
      name: "Resident Evil Requiem - Echoes of Spencer",
      type: "dlc",
      header_image: "https://example.invalid/dlc.jpg",
      release_date: { date: "Mar 18, 2027", coming_soon: true },
    }
  );
  assert.deepEqual(entry, {
    appid: 5857750,
    createdAt: 1234,
    name: "Resident Evil Requiem - Echoes of Spencer",
    headerImage: "https://example.invalid/dlc.jpg",
    steamType: "dlc",
    releaseDate: "2027-03-18",
  });
});

test("manualPinEntryFromDetails falls back without details", () => {
  const entry = manualPinEntryFromDetails({ appid: 5857750, createdAt: 1234 }, null);
  assert.equal(entry.name, "Steam App 5857750");
  assert.equal(entry.headerImage, undefined);
  assert.equal(entry.steamType, undefined);
  assert.equal(entry.releaseDate, null);
});
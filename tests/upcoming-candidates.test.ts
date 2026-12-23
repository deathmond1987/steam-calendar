import test from "node:test";
import assert from "node:assert/strict";
import {
  addOwnedCandidates,
  addWishlistMemoryCandidates,
  applyAppDetails,
  applyReleaseFilters,
  buildUpcomingList,
  dropNonDlcWishlistMemoryCandidates,
  initializeCandidatesFromWishlist,
  MAX_DETAIL_CANDIDATES,
  needsAppDetails,
  removeUnknownLibraryOnly,
  selectDetailCandidates,
  SMALL_LIBRARY_BASE_SCORE,
  WISHLIST_MEMORY_BASE_SCORE,
  type ScratchGame,
} from "../lib/upcoming-candidates.ts";

function scratch(overrides: Partial<ScratchGame>): ScratchGame {
  return {
    appid: 1,
    name: "Game",
    sources: ["wishlist"],
    releaseDate: null,
    dateSource: "unknown",
    steamUrl: "https://store.steampowered.com/app/1/",
    ...overrides,
  };
}

test("wishlist placeholder year-end candidates are demoted and still selected for appdetails", () => {
  const result = initializeCandidatesFromWishlist({
    items: [
      {
        appid: 2439280,
        title: "Clockwork Revolution",
        releaseDateText: "2027-12-31",
        coverImage: "https://example.invalid/cover.jpg",
      },
    ],
    private: false,
    totalKnown: 1,
    details: [],
  });

  const game = result.map.get(2439280);
  assert.ok(game);
  assert.equal(game?.name, "Clockwork Revolution");
  assert.equal(game?.dateSource, "steamYear");
  assert.equal(game?.releaseYear, 2027);
  assert.equal(game?.releaseDate, null);
  assert.equal(game?.wishlistDateText, "2027-12-31");
  assert.ok(needsAppDetails(game, "2026-11-03"));
  assert.ok(selectDetailCandidates(result, "2026-11-03").includes(2439280));
});

test("Steam year-only appdetails keep candidates as year-only after placeholder demotion", () => {
  const result = initializeCandidatesFromWishlist({
    items: [
      {
        appid: 2439280,
        title: "Clockwork Revolution",
        releaseDateText: "2027-12-31",
        coverImage: "https://example.invalid/cover.jpg",
      },
    ],
    private: false,
    totalKnown: 1,
    details: [],
  });

  applyAppDetails(result.map, 2439280, {
    name: "Clockwork Revolution",
    type: "game",
    release_date: { date: "2027", coming_soon: true },
  });

  const game = result.map.get(2439280);
  assert.ok(game);
  assert.equal(game?.dateSource, "steamYear");
  assert.equal(game?.releaseYear, 2027);
  assert.equal(game?.releaseDate, null);
});

test("library DLC entries without full-game references are kept", () => {
  const map = new Map<number, ScratchGame>();
  map.set(123, scratch({ appid: 123, name: "Library DLC", sources: ["library"] }));
  applyAppDetails(map, 123, { type: "DLC", name: "DLC" });

  const game = map.get(123);
  assert.ok(game);
  assert.equal(game.steamType, "dlc");

  applyReleaseFilters(map, "2026-11-05");
  removeUnknownLibraryOnly(map);
  assert.equal(map.has(123), true);
});

test("library DLC entries with full-game references are kept", () => {
  const map = new Map<number, ScratchGame>();
  map.set(123, scratch({ appid: 123, name: "Library DLC", sources: ["library"] }));
  applyAppDetails(map, 123, {
    type: "DLC",
    name: "DLC",
    fullgame: { appid: "100", name: "Base Game" },
  });

  const game = map.get(123);
  assert.ok(game);
  assert.equal(game.steamType, "dlc");

  applyReleaseFilters(map, "2026-11-05");
  removeUnknownLibraryOnly(map);
  assert.equal(map.has(123), true);
});

test("upcoming list keeps steam type, full-game reference and free flag", () => {
  const map = new Map<number, ScratchGame>();
  map.set(123, scratch({ appid: 123, name: "DLC", sources: ["library"] }));
  map.set(456, scratch({ appid: 456, name: "Game", sources: ["wishlist"] }));

  applyAppDetails(map, 123, {
    type: "DLC",
    name: "DLC",
    is_free: false,
    fullgame: { appid: "100", name: "Base Game" },
  });
  applyAppDetails(map, 456, {
    type: "Game",
    name: "Game",
    is_free: true,
  });

  applyReleaseFilters(map, "2026-11-05");
  removeUnknownLibraryOnly(map);

  const list = buildUpcomingList(map);
  assert.equal(list.length, 2);
  assert.deepEqual(
    list.map((game) => [game.appid, game.steamType, game.isFree, game.fullgame]),
    [
      [123, "dlc", false, { appid: 100, name: "Base Game" }],
      [456, "game", true, undefined],
    ]
  );
});

test("non-dlc Steam types are removed from candidates", () => {
  const map = new Map<number, ScratchGame>();
  map.set(123, scratch({ appid: 123, name: "Microtransaction", sources: ["wishlist"] }));
  applyAppDetails(map, 123, { type: "microtransaction", name: "Microtransaction" });
  assert.equal(map.size, 0);
});

test("wishlist DLC candidates with full-game references are kept", () => {
  const result = initializeCandidatesFromWishlist({
    items: [
      {
        appid: 4768180,
        title: "Cronos: Lazarus",
        releaseDateText: "3 Dec, 2026",
        coverImage: "https://example.invalid/cover.jpg",
      },
    ],
    private: false,
    totalKnown: 1,
    details: [],
  });

  applyAppDetails(result.map, 4768180, {
    name: "Cronos: Lazarus",
    type: "dlc",
    fullgame: { appid: "2101960", name: "Cronos: The New Dawn" },
    release_date: { date: "Dec 3, 2026", coming_soon: true },
  });

  const game = result.map.get(4768180);
  assert.ok(game);
  assert.equal(game.sources.includes("wishlist"), true);
  assert.equal(game.releaseDate, "2026-12-03");
  assert.equal(game.dateSource, "steam");

  applyReleaseFilters(result.map, "2026-11-05");
  assert.equal(result.map.has(4768180), true);
});

test("wishlist DLC candidates without full-game references are kept", () => {
  const result = initializeCandidatesFromWishlist({
    items: [
      {
        appid: 1234567,
        title: "Standalone Wishlist DLC",
        releaseDateText: "10 Dec, 2026",
        coverImage: "https://example.invalid/dlc.jpg",
      },
    ],
    private: false,
    totalKnown: 1,
    details: [],
  });

  applyAppDetails(result.map, 1234567, {
    name: "Standalone Wishlist DLC",
    type: "dlc",
    release_date: { date: "Dec 10, 2026", coming_soon: true },
  });

  const game = result.map.get(1234567);
  assert.ok(game);
  assert.equal(game.name, "Standalone Wishlist DLC");
  assert.equal(game.sources.includes("wishlist"), true);
  assert.equal(game.releaseDate, "2026-12-10");
  assert.equal(game.dateSource, "steam");

  applyReleaseFilters(result.map, "2026-11-05");
  assert.equal(result.map.has(1234567), true);
});

test("release filters keep Steam games releasing exactly today", () => {
  const today = "2026-11-06";
  const map = new Map<number, ScratchGame>();
  map.set(
    1,
    scratch({
      appid: 1,
      name: "Releases today",
      releaseDate: "2026-11-06",
      dateSource: "steam",
    })
  );
  map.set(
    2,
    scratch({
      appid: 2,
      name: "Released yesterday",
      releaseDate: "2026-11-05",
      dateSource: "steam",
    })
  );

  applyReleaseFilters(map, today);
  assert.equal(map.has(1), true);
  assert.equal(map.has(2), false);
});

test("release filters remove old Steam year-only candidates only", () => {
  const map = new Map<number, ScratchGame>();
  map.set(1, scratch({ appid: 1, dateSource: "steamYear", releaseYear: 2024 }));
  map.set(2, scratch({ appid: 2, dateSource: "steamYear", releaseYear: 2027 }));
  map.set(3, scratch({ appid: 3, dateSource: "manual", releaseDate: "2024-05-01" }));

  applyReleaseFilters(map, "2027-01-01");
  assert.equal(map.has(1), false);
  assert.equal(map.has(2), true);
  assert.equal(map.has(3), true);
});

test("small library owned candidates are ranked and capped by detail budget", () => {
  const nowMs = Date.parse("2026-11-03T00:00:00.000Z");
  const result = initializeCandidatesFromWishlist({
    items: Array.from({ length: 200 }, (_, index) => ({
      appid: index + 1,
      title: `Wishlist ${index + 1}`,
      releaseDateText: "May 28, 2027",
    })),
    private: false,
    totalKnown: 200,
    details: [],
  });

  const highAppidOwned = Array.from({ length: 50 }, (_, index) => ({
    appid: 2_100_000 + index,
    name: `High recent owned ${index}`,
    playtime_forever: 0,
    time_created: Math.floor(nowMs / 1000),
  }));
  const lowPlayedOwned = Array.from({ length: 100 }, (_, index) => ({
    appid: 1000 + index,
    name: `Old low played owned ${index}`,
    playtime_forever: 100,
    time_created: Math.floor((nowMs - 800 * 24 * 60 * 60 * 1000) / 1000),
  }));

  const addedAll = addOwnedCandidates(result, [...highAppidOwned, ...lowPlayedOwned], nowMs);

  assert.equal(addedAll, false);
  assert.equal(result.map.size, MAX_DETAIL_CANDIDATES);
  assert.equal(result.candidateScores.size, MAX_DETAIL_CANDIDATES);
  for (const owned of highAppidOwned) {
    assert.ok(result.map.has(owned.appid));
    assert.equal(result.candidateScores.get(owned.appid), 11000);
  }
  for (const owned of lowPlayedOwned) {
    assert.equal(result.map.has(owned.appid), false);
  }
});

test("small library owned candidates are added when they fit inside the detail budget", () => {
  const nowMs = Date.parse("2026-11-03T00:00:00.000Z");
  const result = initializeCandidatesFromWishlist({
    items: Array.from({ length: 50 }, (_, index) => ({
      appid: index + 1,
      title: `Wishlist ${index + 1}`,
    })),
    private: false,
    totalKnown: 50,
    details: [],
  });

  const lowPlayedOwned = Array.from({ length: 100 }, (_, index) => ({
    appid: 1000 + index,
    name: `Old low played owned ${index}`,
    playtime_forever: 100,
    time_created: Math.floor((nowMs - 800 * 24 * 60 * 60 * 1000) / 1000),
  }));

  const addedAll = addOwnedCandidates(result, lowPlayedOwned, nowMs);

  assert.equal(addedAll, true);
  assert.equal(result.map.size, 150);
  assert.equal(result.candidateScores.size, 150);
  assert.equal(result.candidateScores.get(1000), SMALL_LIBRARY_BASE_SCORE);
});

test("unknown library-only candidates are excluded by removeUnknownLibraryOnly", () => {
  const nowMs = Date.parse("2026-11-03T00:00:00.000Z");
  const result = initializeCandidatesFromWishlist({
    items: [{ appid: 2, title: "Unknown wishlist title" }],
    private: false,
    totalKnown: 1,
    details: [],
  });

  addOwnedCandidates(
    result,
    [
      {
        appid: 1,
        name: "Unknown library title",
        playtime_forever: 100,
        time_created: Math.floor((nowMs - 800 * 24 * 60 * 60 * 1000) / 1000),
      },
    ],
    nowMs
  );

  assert.ok(result.map.has(1));
  assert.ok(result.map.has(2));

  removeUnknownLibraryOnly(result.map);
  assert.equal(result.map.has(1), false);
  assert.equal(result.map.has(2), true);
});

test("future owned Warhammer candidate is selected and keeps future Steam date after cc fallback", () => {
  const today = "2026-11-03";
  const nowMs = Date.parse(`${today}T00:00:00.000Z`);
  const result = initializeCandidatesFromWishlist({
    items: [],
    private: false,
    totalKnown: 0,
    details: [],
  });

  const oldLowPlayedOwned = Array.from({ length: 300 }, (_, index) => ({
    appid: 1000 + index,
    name: `Old low played owned ${index}`,
    playtime_forever: 100,
    time_created: Math.floor((nowMs - 800 * 24 * 60 * 60 * 1000) / 1000),
  }));

  const warhammer = {
    appid: 2272360,
    name: "Warhammer 40,000: Dawn of War IV",
    playtime_forever: 0,
    time_created: Math.floor((nowMs - 10 * 24 * 60 * 60 * 1000) / 1000),
  };

  const addedAll = addOwnedCandidates(result, [...oldLowPlayedOwned, warhammer], nowMs);
  assert.equal(addedAll, true);
  assert.equal(result.map.size, 1);
  assert.equal(result.map.has(1000), false);
  assert.ok(selectDetailCandidates(result, today).includes(2272360));
  assert.equal(result.candidateScores.get(2272360), 11000);

  applyAppDetails(result.map, 2272360, null);
  const unknownAfterFailedDetails = result.map.get(2272360);
  assert.ok(unknownAfterFailedDetails);
  assert.equal(unknownAfterFailedDetails.releaseDate, null);
  assert.equal(unknownAfterFailedDetails.dateSource, "unknown");

  applyAppDetails(result.map, 2272360, {
    name: "Warhammer 40,000: Dawn of War IV",
    type: "game",
    header_image: "https://example.invalid/warhammer.jpg",
    release_date: { date: "Dec 3, 2026", coming_soon: true },
  });

  applyReleaseFilters(result.map, today);
  removeUnknownLibraryOnly(result.map);

  const game = result.map.get(2272360);
  assert.ok(game);
  assert.equal(game.sources.includes("library"), true);
  assert.equal(game.releaseDate, "2026-12-03");
  assert.equal(game.dateSource, "steam");
  assert.equal(selectDetailCandidates(result, today).includes(2272360), false);
});

test("appdetails preserve price overview and normalized store region in candidates and upcoming games", () => {
  const map = new Map<number, ScratchGame>();
  map.set(123, scratch({ appid: 123 }));

  applyAppDetails(map, 123, {
    type: "Game",
    release_date: { date: "Dec 3, 2026", coming_soon: true },
    price_overview: {
      currency: "eur",
      initial: 3999,
      final: 1999,
      discount_percent: 50,
      initial_formatted: "39,99 €",
      final_formatted: "19,99 €",
    },
  }, "DE");

  const game = map.get(123);
  assert.ok(game);
  assert.equal(game.price?.currency, "eur");
  assert.equal(game.price?.initial_formatted, "39,99 €");
  assert.equal(game.price?.final_formatted, "19,99 €");
  assert.equal(game.priceCc, "de");

  const list = buildUpcomingList(map);
  assert.equal(list[0]?.price?.discount_percent, 50);
  assert.equal(list[0]?.priceCc, "de");
});

test("regional storeCc reselects prefetched candidates without regional price_overview", () => {
  const result = initializeCandidatesFromWishlist(
    {
      items: [{ appid: 1, title: "Known Steam game", releaseDateText: "May 28, 2027" }],
      private: false,
      totalKnown: 1,
      details: [
        {
          appid: 1,
          details: {
            name: "Known Steam game",
            type: "game",
            header_image: "https://example.invalid/cover.jpg",
            release_date: { date: "2027-05-28", coming_soon: true },
          },
        },
      ],
    },
    "DE"
  );

  assert.equal(result.prefetchedAppDetails.has(1), true);
  assert.equal(result.map.get(1)?.price, undefined);
  assert.ok(selectDetailCandidates(result, "2026-11-03", "DE").includes(1));
  assert.equal(selectDetailCandidates(result, "2026-11-03").includes(1), false);
});

test("regional storeCc does not reselect prefetched candidates that already have price_overview", () => {
  const result = initializeCandidatesFromWishlist(
    {
      items: [{ appid: 1, title: "Known Steam game", releaseDateText: "May 28, 2027" }],
      private: false,
      totalKnown: 1,
      details: [
        {
          appid: 1,
          details: {
            name: "Known Steam game",
            type: "game",
            header_image: "https://example.invalid/cover.jpg",
            release_date: { date: "2027-05-28", coming_soon: true },
            price_overview: {
              currency: "eur",
              initial: 3999,
              final: 3999,
              discount_percent: 0,
              initial_formatted: "39,99 €",
              final_formatted: "39,99 €",
            },
          },
        },
      ],
    },
    "DE"
  );

  assert.equal(result.map.get(1)?.priceCc, "de");
  assert.equal(selectDetailCandidates(result, "2026-11-03", "DE").includes(1), false);
});

test("wishlist memory candidates are injected as library-sourced and selected for appdetails", () => {
  const today = "2026-12-23";
  const result = initializeCandidatesFromWishlist({
    items: [],
    private: false,
    totalKnown: 0,
    details: [],
  });

  const added = addWishlistMemoryCandidates(result, [
    { appid: 5857750, name: "Resident Evil Requiem - Echoes of Spencer" },
    { appid: 1111111 },
  ]);

  assert.equal(added, 2);
  const dlc = result.map.get(5857750);
  assert.ok(dlc);
  assert.equal(dlc.name, "Resident Evil Requiem - Echoes of Spencer");
  assert.deepEqual(dlc.sources, ["library"]);
  assert.equal(dlc.releaseDate, null);
  assert.equal(dlc.dateSource, "unknown");
  assert.equal(result.candidateScores.get(5857750), WISHLIST_MEMORY_BASE_SCORE);
  assert.equal(result.map.get(1111111)?.name, "App 1111111");
  // Оба appid отмечены как memory-кандидаты для последующего DLC-фильтра.
  assert.deepEqual([...result.wishlistMemoryAppids].sort(), [1111111, 5857750]);
  assert.ok(selectDetailCandidates(result, today).includes(5857750));
  assert.ok(needsAppDetails(dlc, today));
});

test("wishlist memory injection does not override wishlist or owned candidates", () => {
  const result = initializeCandidatesFromWishlist({
    items: [{ appid: 100, title: "In wishlist" }],
    private: false,
    totalKnown: 1,
    details: [],
  });
  addOwnedCandidates(
    result,
    [
      {
        appid: 200,
        name: "Owned game",
        playtime_forever: 0,
        time_created: Math.floor(Date.now() / 1000),
      },
    ],
    Date.now()
  );

  const added = addWishlistMemoryCandidates(result, [
    { appid: 100, name: "Stale memory name" },
    { appid: 200, name: "Stale memory name 2" },
    { appid: 300, name: "Fresh memory" },
  ]);

  assert.equal(added, 1);
  assert.equal(result.map.get(100)?.name, "In wishlist");
  assert.equal(result.map.get(200)?.name, "Owned game");
  assert.equal(result.map.get(300)?.name, "Fresh memory");
  assert.equal(result.candidateScores.get(100), 10000);
});

test("purchased unreleased DLC survives filters via memory injection and exits after release", () => {
  const today = "2026-12-23";
  const result = initializeCandidatesFromWishlist({
    items: [],
    private: false,
    totalKnown: 0,
    details: [],
  });

  addWishlistMemoryCandidates(result, [
    { appid: 5857750, name: "Resident Evil Requiem - Echoes of Spencer" },
  ]);

  // appdetails подтверждает DLC-тип и будущую дату релиза.
  applyAppDetails(result.map, 5857750, {
    name: "Resident Evil Requiem - Echoes of Spencer",
    type: "dlc",
    header_image: "https://example.invalid/dlc.jpg",
    release_date: { date: "Mar 19, 2027", coming_soon: true },
  });

  // Как в пайплайне: memory-кандидат выживает только при подтверждённом DLC.
  dropNonDlcWishlistMemoryCandidates(result.map, result.wishlistMemoryAppids);
  applyReleaseFilters(result.map, today);
  removeUnknownLibraryOnly(result.map);

  const dlc = result.map.get(5857750);
  assert.ok(dlc, "purchased unreleased DLC must stay in the calendar");
  assert.equal(dlc.releaseDate, "2027-03-19");
  assert.equal(dlc.dateSource, "steam");
  assert.equal(dlc.steamType, "dlc");

  // После релиза DLC выпущен и уходит из календаря.
  const afterReleaseToday = "2027-03-20";
  applyReleaseFilters(result.map, afterReleaseToday);
  assert.equal(result.map.has(5857750), false);
});

test("memory candidate confirmed as non-DLC game is dropped (removed-from-wishlist guard)", () => {
  const today = "2026-12-23";
  const result = initializeCandidatesFromWishlist({
    items: [],
    private: false,
    totalKnown: 0,
    details: [],
  });

  addWishlistMemoryCandidates(result, [{ appid: 500, name: "Removed unreleased game" }]);
  // appdetails подтверждает тип "game" с будущей датой: пользователь удалил её
  // из вишлиста, поэтому память не имеет права возвращать её в календарь.
  applyAppDetails(result.map, 500, {
    name: "Removed unreleased game",
    type: "game",
    header_image: "https://example.invalid/game.jpg",
    release_date: { date: "Jun 1, 2027", coming_soon: true },
  });

  const dropped = dropNonDlcWishlistMemoryCandidates(result.map, result.wishlistMemoryAppids);
  assert.equal(dropped, 1);
  assert.equal(result.map.has(500), false);

  // Сам будущий кандидат прошёл бы applyReleaseFilters, но память его не вернула.
  applyReleaseFilters(result.map, today);
  assert.equal(result.map.has(500), false);
});

test("memory candidate without confirmed data is dropped and removed as unknown library-only", () => {
  const today = "2026-12-23";
  const result = initializeCandidatesFromWishlist({
    items: [],
    private: false,
    totalKnown: 0,
    details: [],
  });

  addWishlistMemoryCandidates(result, [{ appid: 400, name: "Removed from wishlist" }]);
  // appdetails не пришёл (null) — тип и дата неизвестны.
  applyAppDetails(result.map, 400, null);

  // Без подтверждённого DLC-типа memory-кандидат удаляется (независимо от даты).
  const dropped = dropNonDlcWishlistMemoryCandidates(result.map, result.wishlistMemoryAppids);
  assert.equal(dropped, 1);
  assert.equal(result.map.has(400), false);

  applyReleaseFilters(result.map, today);
  removeUnknownLibraryOnly(result.map);

  assert.equal(result.map.has(400), false);
});

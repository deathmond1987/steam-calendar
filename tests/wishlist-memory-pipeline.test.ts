import "./register-test-resolver.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  seedWishlist,
  withIsolatedCache,
} from "./isolated-steam-cache.ts";
import {
  buildWishlistMemorySnapshot,
  wishlistMemoryCacheKey,
} from "../lib/wishlist-memory-core.ts";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Time-independent future Steam-style date ("Mar 18, 2027") N days from now. */
function futureSteamDate(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

const DLC_APPID = 5857750;
const DLC_NAME = "Resident Evil Requiem - Echoes of Spencer";
const BASE_APPID = 3764200;
const WISHLIST_APPID = 700;
const WISHLIST_NAME = "Other Unreleased Game";

// The DLC must stay ahead of "today" whenever the test runs; the wishlist game
// further ahead so both survive applyReleaseFilters.
const DLC_RELEASE_DATE = futureSteamDate(365);
const WISHLIST_RELEASE_DATE = futureSteamDate(400);

function mockFetch(url: URL): Response {
  if (url.pathname.includes("IPlayerService/GetOwnedGames")) {
    // DLC is structurally absent from GetOwnedGames; only the played base game.
    return Response.json({
      response: {
        games: [
          { appid: BASE_APPID, name: "Resident Evil Requiem", playtime_forever: 1650 },
        ],
      },
    });
  }
  if (url.pathname.includes("/api/appdetails")) {
    const appid = url.searchParams.get("appids");
    if (appid === String(DLC_APPID)) {
      return Response.json({
        [String(DLC_APPID)]: {
          success: true,
          data: {
            name: DLC_NAME,
            type: "dlc",
            header_image: "https://example.invalid/dlc-header.jpg",
            release_date: { date: DLC_RELEASE_DATE, coming_soon: true },
            price_overview: {
              currency: "kzt",
              initial: 399900,
              final: 399900,
              discount_percent: 0,
              initial_formatted: "3 999 ₸",
              final_formatted: "3 999 ₸",
            },
          },
        },
      });
    }
    // Everything else (base game, wishlist game) is not enriched here.
    return Response.json({ [String(appid)]: { success: false } });
  }
  // GetItems (attachReleaseTimestamps) and anything else: fail gracefully.
  return new Response("not mocked", { status: 404 });
}

test("purchased-but-unreleased DLC reaches the final calendar via wishlist memory", async () => {
  await withIsolatedCache(
    mockFetch,
    async (libs) => {
      const { collectUpcoming } = await import("../lib/upcoming.ts");
      const steamId = "76561198015461483";

      // Wishlist no longer contains the DLC (it was purchased) but has another
      // unreleased game with cached details so it needs no appdetails call.
      await seedWishlist(libs, steamId, "KZ", {
        items: [
          {
            appid: WISHLIST_APPID,
            title: WISHLIST_NAME,
            releaseDateText: WISHLIST_RELEASE_DATE,
            coverImage: "https://example.invalid/wishlist-header.jpg",
          },
        ],
        private: false,
        totalKnown: 1,
        details: [
          {
            appid: WISHLIST_APPID,
            details: {
              name: WISHLIST_NAME,
              type: "game",
              header_image: "https://example.invalid/wishlist-header.jpg",
              release_date: { date: WISHLIST_RELEASE_DATE, coming_soon: true },
            },
          },
        ],
        status: "complete",
      });

      // Wishlist memory: the DLC was seen in the wishlist before purchase.
      // Object (not JSON string): cacheSet serializes itself.
      const nowMs = Date.now();
      await libs.cacheStore.cacheSet(
        wishlistMemoryCacheKey(steamId),
        buildWishlistMemorySnapshot([{ appid: DLC_APPID, title: DLC_NAME }], nowMs),
        365 * 24 * 60 * 60 * 1000
      );

      const result = await collectUpcoming(
        { steamId, apiKey: "test-api-key", storeCc: "KZ" },
        { tz: null }
      );

      assert.equal(result.wishlistPrivate, false);

      const dlc = result.games.find((game) => game.appid === DLC_APPID);
      assert.ok(dlc, "purchased-but-unreleased DLC must appear in the calendar");
      assert.equal(dlc.name, DLC_NAME);
      assert.ok(dlc.sources.includes("library"), "DLC is treated as owned content");
      assert.equal(dlc.steamType, "dlc");
      assert.ok(dlc.releaseDate, "DLC release date must be attached from appdetails");
      assert.ok(dlc.headerImage, "DLC header image must be attached from appdetails");

      // The normal wishlist candidate is untouched by the memory injection.
      const wishlistGame = result.games.find((game) => game.appid === WISHLIST_APPID);
      assert.ok(wishlistGame, "the regular wishlist game must still be listed");
      assert.ok(wishlistGame.sources.includes("wishlist"));

      // The base game is owned (played) and not an upcoming candidate.
      assert.equal(
        result.games.some((game) => game.appid === BASE_APPID),
        false
      );

      // The memory snapshot survives the build (empty merge, nothing pruned).
      const memory = await libs.cacheStore.cacheGet<{ items: { appid: number }[] }>(
        wishlistMemoryCacheKey(steamId)
      );
      assert.ok(memory, "memory snapshot must persist");
      assert.ok(
        memory.items.some((item) => item.appid === DLC_APPID),
        "the DLC must remain remembered for future builds"
      );
    }
  );
});

test("a game merely removed from the wishlist does not reappear via memory", async () => {
  await withIsolatedCache(
    mockFetch,
    async (libs) => {
      const { collectUpcoming } = await import("../lib/upcoming.ts");
      const steamId = "76561198015461484";
      const removedAppid = 900;

      // Empty wishlist: everything was bought or removed.
      await seedWishlist(libs, steamId, "KZ", {
        items: [],
        private: false,
        totalKnown: 0,
        details: [],
        status: "empty",
      });

      // Memory remembers a REMOVED (not purchased) unreleased game. appdetails
      // confirms a non-DLC type (or none), so the DLC-only guard must drop it.
      const nowMs = Date.now();
      await libs.cacheStore.cacheSet(
        wishlistMemoryCacheKey(steamId),
        buildWishlistMemorySnapshot(
          [{ appid: removedAppid, title: "Removed unreleased game" }],
          nowMs
        ),
        365 * 24 * 60 * 60 * 1000
      );

      const result = await collectUpcoming(
        { steamId, apiKey: "test-api-key", storeCc: "KZ" },
        { tz: null }
      );

      assert.equal(
        result.games.some((game) => game.appid === removedAppid),
        false,
        "a game removed from the wishlist must not reappear in the calendar"
      );
    }
  );
});
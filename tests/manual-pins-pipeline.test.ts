import "./register-test-resolver.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { pacificDateFromTs } from "../lib/early-access-getitems-core.ts";
import { seedWishlist, withIsolatedCache } from "./isolated-steam-cache.ts";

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

function futureIsoDate(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

const PINNED_APPID = 5857750;
const PINNED_NAME = "Resident Evil Requiem - Echoes of Spencer";
const RELEASED_APPID = 910;
const WISHLIST_APPID = 700;
const WISHLIST_NAME = "Other Unreleased Game";

const PINNED_RELEASE = futureSteamDate(365);
const PINNED_RELEASE_ISO = futureIsoDate(365);
const WISHLIST_RELEASE = futureSteamDate(400);
const RELEASED_STEAM_DATE = "Jan 1, 2020";
const RELEASED_ISO = "2020-01-01";

/**
 * Unix seconds at noon UTC on the pinned release date: the Pacific date of a
 * noon-UTC timestamp is always the same calendar day, so it matches
 * PINNED_RELEASE_ISO regardless of DST. MISMATCH_TS lands one day later.
 */
const PIN_TS = Math.floor(Date.parse(`${PINNED_RELEASE_ISO}T12:00:00Z`) / 1000);
const MISMATCH_TS = PIN_TS + 24 * 60 * 60;

/**
 * One pinned appid per release-time test: the GetItems cache key carries no
 * steamId, and the sqlite connection is module-level, so cache entries would
 * leak between tests sharing this process otherwise.
 */
const PIN_APPID_EXACT_TIME = 5857751;
const PIN_APPID_MISMATCHED_TIME = 5857752;
const PIN_APPID_GETITEMS_OUTAGE = 5857753;

function mockFetch(url: URL): Response {
  if (url.pathname.includes("IPlayerService/GetOwnedGames")) {
    return Response.json({ response: { games: [] } });
  }
  if (url.pathname.includes("/api/appdetails")) {
    const appid = url.searchParams.get("appids");
    if (appid === String(PINNED_APPID)) {
      return Response.json({
        [String(PINNED_APPID)]: {
          success: true,
          data: {
            name: PINNED_NAME,
            type: "dlc",
            header_image: "https://example.invalid/dlc-header.jpg",
            release_date: { date: PINNED_RELEASE, coming_soon: true },
          },
        },
      });
    }
    if (appid === String(RELEASED_APPID)) {
      return Response.json({
        [String(RELEASED_APPID)]: {
          success: true,
          data: {
            name: "Already Released Game",
            type: "game",
            release_date: { date: RELEASED_STEAM_DATE, coming_soon: false },
          },
        },
      });
    }
    if (appid === String(WISHLIST_APPID)) {
      return Response.json({
        [String(WISHLIST_APPID)]: {
          success: true,
          data: {
            name: WISHLIST_NAME,
            type: "game",
            release_date: { date: WISHLIST_RELEASE, coming_soon: true },
          },
        },
      });
    }
    return Response.json({ [String(appid)]: { success: false } });
  }
  // GetItems (attachReleaseTimestamps) and anything else: fail gracefully.
  return new Response("not mocked", { status: 404 });
}

/**
 * Fetch stub for the release-time tests: serves appdetails for `pinnedAppid`
 * and reports its release via GetItems at `pinnedReleaseTs` (unix seconds);
 * `null` simulates a total GetItems outage. Everything else falls through to
 * the base mockFetch.
 */
function mockFetchForPinTest(
  pinnedAppid: number,
  pinnedReleaseTs: number | null
): (url: URL) => Response {
  return (url) => {
    if (url.pathname.includes("IStoreBrowseService/GetItems")) {
      if (pinnedReleaseTs === null) return new Response("upstream error", { status: 500 });
      const input = JSON.parse(url.searchParams.get("input_json") ?? "{}") as {
        ids?: { appid: number }[];
      };
      const storeItems = (input.ids ?? []).map(({ appid }) => ({
        appid,
        success: 1,
        name: `Item ${appid}`,
        type: 0,
        release:
          appid === pinnedAppid
            ? { original_steam_release_date: pinnedReleaseTs, is_early_access: false }
            : { is_early_access: false },
      }));
      return Response.json({ response: { store_items: storeItems } });
    }
    if (url.pathname.includes("/api/appdetails")) {
      const appid = url.searchParams.get("appids");
      if (appid === String(pinnedAppid)) {
        return Response.json({
          [appid]: {
            success: true,
            data: {
              name: PINNED_NAME,
              type: "dlc",
              header_image: "https://example.invalid/dlc-header.jpg",
              release_date: { date: PINNED_RELEASE, coming_soon: true },
            },
          },
        });
      }
    }
    return mockFetch(url);
  };
}

async function insertUser(steamId: string): Promise<void> {
  const { runStatement } = await import("../lib/sqlite.ts");
  await runStatement(
    "INSERT OR IGNORE INTO users (steam_id, created_at, updated_at) VALUES (?, ?, ?)",
    steamId,
    1,
    1
  );
}

async function seedEmptyWishlist(
  libs: Parameters<Parameters<typeof withIsolatedCache>[1]>[0],
  steamId: string
): Promise<void> {
  await seedWishlist(libs, steamId, "KZ", {
    items: [],
    private: false,
    totalKnown: 0,
    details: [],
    status: "empty",
  });
}

test("a manually pinned unreleased DLC reaches the feed and can be removed", async () => {
  await withIsolatedCache(mockFetch, async (libs) => {
    const { loadCalendarFeedDataUncached } = await import("../lib/calendar-feed-data.ts");
    const { addManualPin, listManualPinEntries, removeManualPin } = await import(
      "../lib/manual-pins.ts"
    );
    const steamId = "76561198000000101";
    await insertUser(steamId);
    // Empty wishlist: the pipeline alone sees nothing to schedule.
    await seedEmptyWishlist(libs, steamId);

    const session = { steamId, apiKey: "test-api-key", storeCc: "KZ" };
    const added = await addManualPin(
      { steamId, storeCc: "KZ" },
      `https://store.steampowered.com/app/${PINNED_APPID}/Resident_Evil_Requiem_Echoes_of_Spencer/`
    );
    assert.equal(added.ok, true, `pin add must succeed, got ${JSON.stringify(added)}`);

    // The management list summarizes the pin from Steam details.
    const entries = await listManualPinEntries({ steamId, storeCc: "KZ" });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].appid, PINNED_APPID);
    assert.equal(entries[0].name, PINNED_NAME);
    assert.equal(entries[0].steamType, "dlc");
    assert.equal(entries[0].releaseDate, PINNED_RELEASE_ISO);

    // The pin card surfaces in the shared feed (calendar page, ICS, bridge).
    const feed = await loadCalendarFeedDataUncached(session, null);
    const pinned = feed.result.games.find((game) => game.appid === PINNED_APPID);
    assert.ok(pinned, "the manually pinned DLC must appear in the calendar feed");
    assert.equal(pinned.name, PINNED_NAME);
    assert.ok(pinned.sources.includes("library"));
    assert.equal(pinned.steamType, "dlc");
    assert.equal(pinned.releaseDate, PINNED_RELEASE_ISO);
    assert.equal(pinned.headerImage, "https://example.invalid/dlc-header.jpg");

    // Removing the pin takes the card out of the feed on the next load.
    assert.equal(await removeManualPin(steamId, PINNED_APPID), true);
    const afterRemoval = await loadCalendarFeedDataUncached(session, null);
    assert.equal(
      afterRemoval.result.games.some((game) => game.appid === PINNED_APPID),
      false,
      "a removed pin must not linger in the calendar"
    );
  });
});

test("a pin for an app already in the calendar never duplicates it", async () => {
  await withIsolatedCache(mockFetch, async (libs) => {
    const { loadCalendarFeedDataUncached } = await import("../lib/calendar-feed-data.ts");
    const { addManualPin } = await import("../lib/manual-pins.ts");
    const steamId = "76561198000000102";
    await insertUser(steamId);

    // The wishlist game is collected by the normal pipeline.
    await seedWishlist(libs, steamId, "KZ", {
      items: [
        {
          appid: WISHLIST_APPID,
          title: WISHLIST_NAME,
          releaseDateText: WISHLIST_RELEASE,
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
            release_date: { date: WISHLIST_RELEASE, coming_soon: true },
          },
        },
      ],
      status: "complete",
    });

    // Pinning the same appid on top is accepted but must not duplicate.
    const added = await addManualPin({ steamId, storeCc: "KZ" }, String(WISHLIST_APPID));
    assert.equal(added.ok, true);

    const feed = await loadCalendarFeedDataUncached(
      { steamId, apiKey: "test-api-key", storeCc: "KZ" },
      null
    );
    const matches = feed.result.games.filter((game) => game.appid === WISHLIST_APPID);
    assert.equal(matches.length, 1, "the pipeline version must win, no duplicate card");
    assert.ok(matches[0].sources.includes("wishlist"), "the pipeline (wishlist) version is kept");
  });
});

test("released pins are rejected on add and never surface in the feed", async () => {
  await withIsolatedCache(mockFetch, async (libs) => {
    const { loadCalendarFeedDataUncached } = await import("../lib/calendar-feed-data.ts");
    const { addManualPin, listManualPinEntries } = await import("../lib/manual-pins.ts");
    const { MANUAL_CALENDAR_PINS_INSERT_SQL } = await import("../lib/manual-pins-core.ts");
    const { runStatement } = await import("../lib/sqlite.ts");
    const steamId = "76561198000000103";
    await insertUser(steamId);
    await seedEmptyWishlist(libs, steamId);

    // Adding an already-released app is refused with a clear error.
    const added = await addManualPin({ steamId, storeCc: "KZ" }, String(RELEASED_APPID));
    assert.equal(added.ok, false);
    assert.equal(added.error, "already_released");

    // A pin that outlived its release (pinned before, released since) stays in
    // the management list but never reaches the calendar.
    await runStatement(MANUAL_CALENDAR_PINS_INSERT_SQL, steamId, RELEASED_APPID, Date.now());
    const feed = await loadCalendarFeedDataUncached(
      { steamId, apiKey: "test-api-key", storeCc: "KZ" },
      null
    );
    assert.equal(
      feed.result.games.some((game) => game.appid === RELEASED_APPID),
      false,
      "a released pin must be dropped from the calendar"
    );
    const entries = await listManualPinEntries({ steamId, storeCc: "KZ" });
    assert.equal(entries.length, 1, "the pin record survives until removed manually");
    assert.equal(entries[0].releaseDate, RELEASED_ISO);
  });
});

test("manual pin adds validate their input before touching Steam", async () => {
  await withIsolatedCache(mockFetch, async (libs) => {
    void libs;
    const { addManualPin } = await import("../lib/manual-pins.ts");
    const steamId = "76561198000000104";

    assert.deepEqual(await addManualPin({ steamId, storeCc: "KZ" }, ""), {
      ok: false,
      error: "invalid_input",
    });
    assert.deepEqual(await addManualPin({ steamId, storeCc: "KZ" }, "abc"), {
      ok: false,
      error: "invalid_input",
    });
    assert.deepEqual(await addManualPin({ steamId, storeCc: "KZ" }, "https://example.com/app/5"), {
      ok: false,
      error: "invalid_input",
    });
    assert.deepEqual(await addManualPin({ steamId, storeCc: "KZ" }, "0"), {
      ok: false,
      error: "invalid_input",
    });
    // A well-formed appid that Steam does not know is "not found".
    assert.deepEqual(await addManualPin({ steamId, storeCc: "KZ" }, "999999"), {
      ok: false,
      error: "not_found",
    });
  });
});

async function pinApp(steamId: string, appid: number): Promise<void> {
  const { addManualPin } = await import("../lib/manual-pins.ts");
  const added = await addManualPin({ steamId, storeCc: "KZ" }, String(appid));
  assert.equal(added.ok, true, `pin add must succeed, got ${JSON.stringify(added)}`);
}

test("a pinned card carries the exact release time Steam reports via GetItems", async () => {
  assert.equal(
    pacificDateFromTs(PIN_TS),
    PINNED_RELEASE_ISO,
    "fixture: the timestamp must land on the pinned release date"
  );
  await withIsolatedCache(
    mockFetchForPinTest(PIN_APPID_EXACT_TIME, PIN_TS),
    async (libs) => {
      const { loadCalendarFeedDataUncached } = await import("../lib/calendar-feed-data.ts");
      const steamId = "76561198000000105";
      await insertUser(steamId);
      await seedEmptyWishlist(libs, steamId);
      await pinApp(steamId, PIN_APPID_EXACT_TIME);

      const feed = await loadCalendarFeedDataUncached(
        { steamId, apiKey: "test-api-key", storeCc: "KZ" },
        null
      );
      const pinned = feed.result.games.find((game) => game.appid === PIN_APPID_EXACT_TIME);
      assert.ok(pinned, "the pinned card must still reach the feed");
      assert.equal(pinned.releaseTs, PIN_TS, "the card must show Steam's exact release moment");
    }
  );
});

test("a pinned card stays without a time when Steam's timestamp does not match the date", async () => {
  assert.notEqual(
    pacificDateFromTs(MISMATCH_TS),
    PINNED_RELEASE_ISO,
    "fixture: the timestamp must land on a different date"
  );
  await withIsolatedCache(
    mockFetchForPinTest(PIN_APPID_MISMATCHED_TIME, MISMATCH_TS),
    async (libs) => {
      const { loadCalendarFeedDataUncached } = await import("../lib/calendar-feed-data.ts");
      const steamId = "76561198000000106";
      await insertUser(steamId);
      await seedEmptyWishlist(libs, steamId);
      await pinApp(steamId, PIN_APPID_MISMATCHED_TIME);

      const feed = await loadCalendarFeedDataUncached(
        { steamId, apiKey: "test-api-key", storeCc: "KZ" },
        null
      );
      const pinned = feed.result.games.find((game) => game.appid === PIN_APPID_MISMATCHED_TIME);
      assert.ok(pinned, "the pinned card must still reach the feed");
      assert.equal(
        pinned.releaseTs,
        undefined,
        "a timestamp on a different date must not become the card's time"
      );
    }
  );
});

test("a pinned card still reaches the feed when the GetItems lookup fails", async () => {
  await withIsolatedCache(
    mockFetchForPinTest(PIN_APPID_GETITEMS_OUTAGE, null),
    async (libs) => {
      const { loadCalendarFeedDataUncached } = await import("../lib/calendar-feed-data.ts");
      const steamId = "76561198000000107";
      await insertUser(steamId);
      await seedEmptyWishlist(libs, steamId);
      await pinApp(steamId, PIN_APPID_GETITEMS_OUTAGE);

      const feed = await loadCalendarFeedDataUncached(
        { steamId, apiKey: "test-api-key", storeCc: "KZ" },
        null
      );
      const pinned = feed.result.games.find((game) => game.appid === PIN_APPID_GETITEMS_OUTAGE);
      assert.ok(pinned, "a GetItems outage must not drop the pin");
      assert.equal(pinned.releaseTs, undefined, "without Steam data the card simply has no time");
    }
  );
});
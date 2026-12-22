import "./register-test-resolver.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateGame,
  countCalls,
  pricedWishlist,
  pricelessWishlist,
  readEnvelope,
  seedAggregate,
  seedWishlist,
  waitForFreshRow,
  wishlistKey,
  withIsolatedCache,
} from "./isolated-steam-cache.ts";

const noPricesAnywhere = (url: URL): Response => {
  if (url.pathname.includes("GetWishlistItemCount")) {
    return Response.json({ response: { count: 1 } }, { status: 200, headers: { "x-eresult": "1" } });
  }
  if (url.pathname.includes("GetWishlist")) {
    return Response.json({ response: { items: [{ appid: 300 }] } }, { status: 200, headers: { "x-eresult": "1" } });
  }
  if (url.pathname.includes("/api/appdetails")) {
    return Response.json({ "300": { success: true, data: { name: "Released Game", type: "game" } } });
  }
  return new Response("not mocked", { status: 404 });
};

const refreshedPricedWishlist = (url: URL): Response => {
  if (url.pathname.includes("GetWishlistItemCount")) {
    return Response.json({ response: { count: 1 } }, { status: 200, headers: { "x-eresult": "1" } });
  }
  if (url.pathname.includes("GetWishlist")) {
    return Response.json({ response: { items: [{ appid: 400 }] } }, { status: 200, headers: { "x-eresult": "1" } });
  }
  if (url.pathname.includes("/api/appdetails")) {
    return Response.json({
      "400": {
        success: true,
        data: {
          name: "Stale Game",
          type: "game",
          price_overview: { currency: "eur", initial: 2500, final: 2500, discount_percent: 0 },
        },
      },
    });
  }
  return new Response("not mocked", { status: 404 });
};

test("a calendar aggregate without prices is not served as a ready zero", async () => {
  await withIsolatedCache(() => new Response("not mocked", { status: 404 }), async (libs) => {
    const steamId = "10000000000000001";
    const storeCc = "DE";
    await seedAggregate(libs, steamId, storeCc, [aggregateGame(100, "Released Game")]);

    const result = await libs.wishlistTotalCache.getWishlistTotalForSession(
      { steamId, storeCc },
      { refresh: false }
    );

    assert.equal(result.ready, false);
    assert.equal(result.reason, "not_cached");
    assert.equal(result.totalCents, undefined);
    assert.equal(result.count, undefined);
    assert.deepEqual(libs.calls, []);
  });
});

test("a refresh that finds no prices reports no_prices instead of zero", async () => {
  await withIsolatedCache(noPricesAnywhere, async (libs) => {
    const steamId = "10000000000000002";
    const storeCc = "DE";
    await seedAggregate(libs, steamId, storeCc, [aggregateGame(300, "Released Game")]);

    const result = await libs.wishlistTotalCache.getWishlistTotalForSession(
      { steamId, storeCc },
      { refresh: true }
    );

    assert.equal(result.ready, false);
    assert.equal(result.reason, "no_prices");
    assert.equal(result.totalCents, undefined);
    assert.deepEqual(result.items, []);
    assert.ok(countCalls(libs.calls, "GetWishlist") >= 1);
  });
});

test("a fresh cached wishlist without prices stays terminal instead of refetching every render", async () => {
  await withIsolatedCache(() => new Response("not mocked", { status: 404 }), async (libs) => {
    const steamId = "10000000000000005";
    const storeCc = "DE";
    await seedAggregate(libs, steamId, storeCc, [aggregateGame(300, "Released Game")]);
    await seedWishlist(libs, steamId, storeCc, pricelessWishlist(300, "Released Game"));

    const result = await libs.wishlistTotalCache.getWishlistTotalForSession(
      { steamId, storeCc },
      { refresh: false }
    );

    assert.equal(result.ready, false);
    assert.equal(result.reason, "no_prices");
    assert.equal(result.totalCents, undefined);
    assert.deepEqual(libs.calls, []);
  });
});

test("a fresh wishlist cache is served without touching Steam", async () => {
  await withIsolatedCache(() => new Response("not mocked", { status: 404 }), async (libs) => {
    const steamId = "10000000000000003";
    const storeCc = "DE";
    await seedWishlist(libs, steamId, storeCc, pricedWishlist(400, "Fresh Game", 1500));

    const result = await libs.wishlistTotalCache.getWishlistTotalForSession(
      { steamId, storeCc },
      { refresh: false }
    );

    assert.equal(result.ready, true);
    assert.equal(result.totalCents, 1500);
    assert.equal(result.currency, "eur");
    assert.deepEqual(libs.calls, []);
  });
});

test("a soft expired wishlist still serves its prices and refreshes in the background", async () => {
  await withIsolatedCache(refreshedPricedWishlist, async (libs) => {
    const steamId = "10000000000000004";
    const storeCc = "DE";
    const staleFetchedAt = await seedWishlist(
      libs,
      steamId,
      storeCc,
      pricedWishlist(400, "Stale Game", 2500),
      { fetchedAt: Date.now() - libs.wishlistCacheCore.WISHLIST_SOFT_CACHE_TTL_MS - 60_000 }
    );
    const key = wishlistKey(libs, steamId, storeCc);

    const result = await libs.wishlistTotalCache.getWishlistTotalForSession(
      { steamId, storeCc },
      { refresh: false }
    );

    assert.equal(result.ready, true);
    assert.equal(result.totalCents, 2500);
    assert.equal(result.currency, "eur");

    const envelope = await waitForFreshRow(libs, key, staleFetchedAt);
    assert.ok(envelope.softExpiresAt > Date.now());
    assert.ok(countCalls(libs.calls, "GetWishlist") >= 1);

    const served = await libs.wishlistTotalCache.getWishlistTotalForSession(
      { steamId, storeCc },
      { refresh: false }
    );
    assert.equal(served.ready, true);
    assert.equal(served.totalCents, 2500);
  });
});

test("a fresh priceless wishlist of unreleased games is an honest zero, not no_prices", async () => {
  await withIsolatedCache(() => new Response("not mocked", { status: 404 }), async (libs) => {
    const steamId = "10000000000000007";
    const storeCc = "DE";
    await seedWishlist(libs, steamId, storeCc, {
      items: [{ appid: 700, title: "Unreleased Game" }],
      private: false,
      totalKnown: 1,
      details: [
        {
          appid: 700,
          details: {
            name: "Unreleased Game",
            release_date: { date: "2027", coming_soon: true },
          },
        },
      ],
      status: "complete",
    });

    const result = await libs.wishlistTotalCache.getWishlistTotalForSession(
      { steamId, storeCc },
      { refresh: false }
    );

    assert.equal(result.ready, true);
    assert.equal(result.totalCents, 0);
    assert.equal(result.currency, null);
    assert.equal(result.count, 0);
    assert.deepEqual(result.items, []);
    assert.deepEqual(libs.calls, []);
  });
});

test("a mix of unreleased and dateless priceless games still reports no_prices", async () => {
  await withIsolatedCache(() => new Response("not mocked", { status: 404 }), async (libs) => {
    const steamId = "10000000000000008";
    const storeCc = "DE";
    await seedWishlist(libs, steamId, storeCc, {
      items: [
        { appid: 701, title: "Unreleased Game" },
        { appid: 702, title: "Mystery Game" },
      ],
      private: false,
      totalKnown: 2,
      details: [
        {
          appid: 701,
          details: {
            name: "Unreleased Game",
            release_date: { date: "2027-06-01", coming_soon: true },
          },
        },
        { appid: 702, details: { name: "Mystery Game" } },
      ],
      status: "complete",
    });

    const result = await libs.wishlistTotalCache.getWishlistTotalForSession(
      { steamId, storeCc },
      { refresh: false }
    );

    assert.equal(result.ready, false);
    assert.equal(result.reason, "no_prices");
    assert.equal(result.totalCents, undefined);
  });
});

test("an all-owned wishlist stays an honest zero instead of an error", async () => {
  await withIsolatedCache(() => new Response("not mocked", { status: 404 }), async (libs) => {
    const steamId = "10000000000000006";
    const apiKey = "all-owned-test-key";
    const storeCc = "DE";
    const { ownedCacheKey } = await import("../lib/steam-core.ts");
    await libs.cacheStore.cacheSet(
      ownedCacheKey(steamId, apiKey),
      [{ appid: 600, name: "Purchased Game", playtime_forever: 5 }],
      10 * 60 * 1000
    );
    await seedAggregate(libs, steamId, storeCc, [
      aggregateGame(600, "Purchased Game", { currency: "eur", initial: 2000, final: 2000 }),
    ]);
    await seedWishlist(libs, steamId, storeCc, {
      items: [{ appid: 600, title: "Purchased Game" }],
      private: false,
      totalKnown: 1,
      status: "complete",
    });

    const result = await libs.wishlistTotalCache.getWishlistTotalForSession(
      { steamId, apiKey, storeCc },
      { refresh: false }
    );

    assert.equal(result.ready, true);
    assert.equal(result.totalCents, 0);
    assert.equal(result.currency, null);
    assert.equal(result.count, 0);
    assert.deepEqual(result.items, []);
    assert.ok(await readEnvelope(libs, wishlistKey(libs, steamId, storeCc)));
  });
});

test("an unreleased-only zero keeps the store region currency", async () => {
  await withIsolatedCache(() => new Response("not mocked", { status: 404 }), async (libs) => {
    const steamId = "10000000000000009";
    const storeCc = "KZ";
    await seedWishlist(libs, steamId, storeCc, {
      items: [{ appid: 703, title: "Unreleased Game" }],
      private: false,
      totalKnown: 1,
      details: [
        {
          appid: 703,
          details: {
            name: "Unreleased Game",
            release_date: { date: "2027", coming_soon: true },
          },
        },
      ],
      status: "complete",
    });

    const result = await libs.wishlistTotalCache.getWishlistTotalForSession(
      { steamId, storeCc },
      { refresh: false }
    );

    assert.equal(result.ready, true);
    assert.equal(result.totalCents, 0);
    assert.equal(result.currency, "KZT");
    assert.deepEqual(result.items, []);
    assert.deepEqual(libs.calls, []);
  });
});

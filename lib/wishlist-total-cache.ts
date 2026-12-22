import "server-only";

import { readUpcomingCache, upcomingCacheKey } from "./aggregate-cache";
import { cacheGet, deleteCacheByExactOrPrefix } from "./cache-store";
import { todayISO } from "./calendar";
import type { TzSpec } from "./release-time-core";
import { logDebug } from "./debug";
import { getOwnedGames } from "./steam";
import { ownedCacheKey } from "./steam-core";
import { normalizeSteamStoreCc, steamStoreCurrencyCode } from "./store-cc";
import { collectUpcoming, type UpcomingResult } from "./upcoming";
import type { IdentifiedSession, SteamSession } from "./types";
import { aggregateWishlistGuardReason, wishlistTotalGuardReason } from "./wishlist-core.ts";
import { fetchWishlist, readCachedWishlist, type WishlistResult } from "./wishlist";
import {
  computeWishlistPriceTotal,
  filterWishlistPriceCandidatesByCurrentWishlist,
  isWishlistBuyableCandidate,
  markOwnedCandidates,
  mergeWishlistPriceCandidates,
  ownedAppIdSet,
  wishlistAppIdSetFromCacheResult,
  wishlistCandidatesFromCacheResult,
  wishlistCardFieldsFromUpcomingGame,
  wishlistCandidatesAllUnreleased,
  wishlistItemEntriesFromCandidates,
  withWishlistCardFields,
  type OwnedAppIdEntryLike,
  type WishlistPriceCandidate,
  type WishlistTotalResponse,
} from "./wishlist-total";

function emptyTotal(
  items: WishlistTotalResponse["items"] = [],
  currency?: string | null
): WishlistTotalResponse {
  return {
    ready: true,
    totalCents: 0,
    discountTotalCents: 0,
    discountCount: 0,
    count: 0,
    currency: currency ?? null,
    items,
    discounts: [],
  };
}


async function ownedAppIdsForSession(
  steamId: string,
  apiKey: string | undefined,
  refresh: boolean
): Promise<Set<number>> {
  if (!apiKey) return new Set<number>();

  try {
  if (refresh) {
    await deleteCacheByExactOrPrefix(ownedCacheKey(steamId, apiKey));
    return ownedAppIdSet(await getOwnedGames(steamId, apiKey));
  }

    const owned = await cacheGet<OwnedAppIdEntryLike[]>(ownedCacheKey(steamId, apiKey));
    return ownedAppIdSet(owned);
  } catch (error) {
    logDebug("wishlistTotal.ownedCache.failed", { error: String(error) });
    return new Set<number>();
  }
}

function candidatesFromCaches(
  aggregate: UpcomingResult | undefined,
  wishlist: WishlistResult | undefined,
  normalizedStoreCc: string | undefined
): WishlistPriceCandidate[] {
  const aggregateCandidates: WishlistPriceCandidate[] = aggregate
    ? aggregate.games.map((game) =>
        withWishlistCardFields(
          {
            appid: game.appid,
            name: game.name,
            steamUrl: game.steamUrl,
            sources: game.sources,
            price: game.price,
            priceCc: game.priceCc,
          },
          wishlistCardFieldsFromUpcomingGame(game)
        )
      )
    : [];
  const wishlistCandidates = wishlist
    ? wishlistCandidatesFromCacheResult(wishlist, normalizedStoreCc)
    : [];

  return mergeWishlistPriceCandidates(aggregateCandidates, wishlistCandidates);
}

export async function getWishlistTotalForSession(
  session: SteamSession | null,
  options: { refresh?: boolean; force?: boolean; tz?: TzSpec | null } = {}
): Promise<WishlistTotalResponse> {
  const steamId = session?.steamId;
  if (!session || !steamId) {
    return { ready: false, reason: "signed_out" };
  }

  const refresh = options.refresh === true || options.force === true;
  const normalizedStoreCc = normalizeSteamStoreCc(session.storeCc);
  const identifiedSession: IdentifiedSession = { ...session, steamId };
  const aggregateKey = upcomingCacheKey(
    {
      steamId,
      apiKey: session.apiKey,
      storeCc: session.storeCc,
    },
    todayISO(options.tz)
  );
  let wishlistFresh = false;
  const readWishlistCache = async (): Promise<WishlistResult | undefined> => {
    const hit = await readCachedWishlist(identifiedSession.steamId, identifiedSession.storeCc);
    wishlistFresh = hit?.state === "fresh";
    return hit?.result;
  };

  try {
    const aggregateEntry = await readUpcomingCache<UpcomingResult>(cacheGet, aggregateKey);
    let aggregate = aggregateEntry?.value;
    let wishlist = await readWishlistCache();
    let wishlistCheckedForRefresh = false;

    if (options.force === true) {
      try {
        aggregate = await collectUpcoming(identifiedSession, { force: true, tz: options.tz });
        wishlist = await readWishlistCache();
      } catch (error) {
        logDebug("wishlistTotal.forceRefresh.failed", {
          steamId,
          storeCc: normalizedStoreCc,
          error: String(error),
        });
        if (!aggregate && !wishlist) {
          logDebug("wishlistTotal.not_cached", {
            steamId,
            storeCc: normalizedStoreCc,
            hasAggregate: false,
            hasWishlist: false,
          });
          return { ready: false, reason: "not_cached" };
        }
      }
    } else if (!aggregate && !wishlist) {
      if (!refresh) {
        logDebug("wishlistTotal.not_cached", {
          steamId,
          storeCc: normalizedStoreCc,
          hasAggregate: false,
          hasWishlist: false,
        });
        return { ready: false, reason: "not_cached" };
      }

      try {
        aggregate = await collectUpcoming(identifiedSession, { tz: options.tz });
        wishlist = await readWishlistCache();
        wishlistCheckedForRefresh = true;
      } catch (error) {
        logDebug("wishlistTotal.refresh.failed", {
          steamId,
          storeCc: normalizedStoreCc,
          error: String(error),
        });
        return { ready: false, reason: "not_cached" };
      }
    }

    const shouldRefreshCaches =
      refresh && !wishlistCheckedForRefresh && (!wishlist || options.force === true);

    if (shouldRefreshCaches) {
      try {
        wishlist = await fetchWishlist(steamId, normalizedStoreCc, { refresh: true });
        wishlistFresh = true;
      } catch (error) {
        logDebug("wishlistTotal.refreshWishlist.failed", {
          steamId,
          storeCc: normalizedStoreCc,
          error: String(error),
        });
        if (!wishlist) {
          return { ready: false, reason: "wishlist_failed" };
        }
      }
    }

    if (refresh && !wishlist) {
      logDebug("wishlistTotal.refreshWishlist.missing", {
        steamId,
        storeCc: normalizedStoreCc,
        hasAggregate: Boolean(aggregate),
      });
      return { ready: false, reason: "wishlist_failed" };
    }

    const guardReason = wishlist
      ? wishlistTotalGuardReason(wishlist)
      : aggregateWishlistGuardReason(aggregate, wishlist);
    if (guardReason) {
      logDebug("wishlistTotal.guard", {
        steamId,
        storeCc: normalizedStoreCc,
        reason: guardReason,
        hasAggregate: Boolean(aggregate),
        hasWishlist: Boolean(wishlist),
        aggregatePrivate: aggregate?.wishlistPrivate ?? null,
        aggregateStatus: aggregate?.wishlistStatus ?? null,
        wishlistPrivate: wishlist?.private ?? null,
        wishlistStatus: wishlist?.status ?? null,
      });
      return { ready: false, reason: guardReason };
    }

    const ownedAppIds = await ownedAppIdsForSession(steamId, session.apiKey, options.force === true);
    const currentWishlistAppids = wishlist
      ? wishlistAppIdSetFromCacheResult(wishlist)
      : undefined;
    const candidates = markOwnedCandidates(
      filterWishlistPriceCandidatesByCurrentWishlist(
        candidatesFromCaches(aggregate, wishlist, normalizedStoreCc),
        currentWishlistAppids
      ),
      ownedAppIds
    );
    const items = wishlistItemEntriesFromCandidates(candidates);
    const total = computeWishlistPriceTotal(candidates, normalizedStoreCc);
    if (total) return { ready: true, ...total, items };

    const buyable = candidates.filter(isWishlistBuyableCandidate);
    if (buyable.length === 0) return emptyTotal(items, steamStoreCurrencyCode(normalizedStoreCc));

    const pricesCurrent = refresh || wishlistFresh;

    if (pricesCurrent) {
      // Every buyable candidate is provably unreleased (Steam says so via
      // coming_soon, or only future dates are known): there is nothing to
      // buy yet, which is an honest zero, not a missing-data failure.
      const comingSoonAppids = new Set<number>();
      for (const entry of wishlist?.details ?? []) {
        if (entry?.details?.release_date?.coming_soon === true) comingSoonAppids.add(entry.appid);
      }
      const unreleased = wishlistCandidatesAllUnreleased(buyable, {
        comingSoonAppids,
        today: todayISO(options.tz),
      });
      if (unreleased) {
        logDebug("wishlistTotal.unreleased_only", {
          steamId,
          storeCc: normalizedStoreCc,
          buyable: buyable.length,
          comingSoon: comingSoonAppids.size,
        });
        return emptyTotal(items, steamStoreCurrencyCode(normalizedStoreCc));
      }
    }

    logDebug("wishlistTotal.no_prices", {
      steamId,
      storeCc: normalizedStoreCc,
      buyable: buyable.length,
      hasAggregate: Boolean(aggregate),
      hasWishlist: Boolean(wishlist),
      refresh,
      wishlistFresh,
      pricesCurrent,
    });

    return pricesCurrent
      ? { ready: false, reason: "no_prices", items }
      : { ready: false, reason: "not_cached", items };
  } catch (error) {
    logDebug("wishlistTotal.api.failed", { error: String(error) });
    return { ready: false, reason: "error" };
  }
}

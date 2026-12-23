import { processSingleton } from "./process-singleton.ts";
import "server-only";
import type { IdentifiedSession, UpcomingGame } from "./types";
import { normalizeSteamStoreCc } from "./store-cc.ts";
import { logDebug, sanitizeDebugError } from "./debug";
import { getOwnedGames, getAppDetails, type AppDetails } from "./steam";
import { fetchWishlist } from "./wishlist";
import { todayISO } from "./calendar";
import type { TzSpec } from "./release-time-core";
import { cacheGet, cacheSet } from "./cache-store";
import { loadUpcomingWithCache, upcomingCacheTtlMs } from "./aggregate-cache";
import type { WishlistResultStatus } from "./wishlist-core.ts";
import { applyKnownWishlistDatesAfterDetails } from "./release-dates.ts";
import {
  addOwnedCandidates,
  addWishlistMemoryCandidates,
  applyAppDetails,
  applyReleaseFilters,
  buildUpcomingList,
  dropNonDlcWishlistMemoryCandidates,
  emptyCandidateResult,
  initializeCandidatesFromWishlist,
  removeUnknownLibraryOnly,
  selectDetailCandidates,
  toUpcomingResult,
  type CandidateBuildResult,
  type ScratchGame,
} from "./upcoming-candidates.ts";
import { resolveWishlistMemoryCandidates } from "./wishlist-memory-core.ts";
import { persistWishlistMemory, readWishlistMemorySnapshot } from "./wishlist-memory.ts";
import { getEarlyAccessStatusBatch } from "./early-access-getitems";
import { earlyAccessStoreCc } from "./early-access-core.ts";
import { releaseTsMatchingDate } from "./early-access-getitems-core.ts";

export interface UpcomingResult {
  games: UpcomingGame[];
  warnings: string[];
  libraryAvailable: boolean;
  wishlistPrivate: boolean;
  wishlistPartial: boolean;
  wishlistShown: number;
  wishlistTotalKnown?: number;
  wishlistStatus?: WishlistResultStatus;
}

const pendingUpcoming = processSingleton("pendingUpcoming", () => new Map<string, Promise<UpcomingResult>>());
const MAX_EARLY_OWNED_DETAIL_PREFETCH = 30;
const TRANSIENT_UPCOMING_TTL_MS = 30_000;

function upcomingResultCacheTtl(value: UpcomingResult): number {
  if (
    value.warnings.includes("steamApi") ||
    value.warnings.includes("noApiKey") ||
    value.warnings.includes("wishlistFailed")
  ) {
    return TRANSIENT_UPCOMING_TTL_MS;
  }
  return upcomingCacheTtlMs();
}

export async function collectUpcoming(
  session: IdentifiedSession,
  options: { force?: boolean; tz?: TzSpec | null } = {}
): Promise<UpcomingResult> {
  const today = todayISO(options.tz);

  return loadUpcomingWithCache<UpcomingResult>({
    context: {
      steamId: session.steamId,
      apiKey: session.apiKey,
      storeCc: session.storeCc,
      today,
    },
    cacheGet,
    cacheSet,
    pending: pendingUpcoming,
    force: options.force === true,
    factory: (_cacheKey, apiKeyHash) =>
      collectUpcomingUncached(session, today, apiKeyHash),
    ttlMs: upcomingResultCacheTtl,
    onRefreshError: (error) => {
      logDebug("upcoming.cache.refresh_failed", {
        error: sanitizeDebugError(error),
      });
    },
  });
}

async function attachReleaseTimestamps(
  map: Map<number, ScratchGame>,
  storeCc: string | null | undefined
): Promise<void> {
  const targets: ScratchGame[] = [];
  for (const game of map.values()) {
    if (game.releaseDate && game.dateSource === "steam") targets.push(game);
  }
  if (!targets.length) return;
  try {
    const statuses = await getEarlyAccessStatusBatch(
      targets.map((game) => game.appid),
      earlyAccessStoreCc(storeCc)
    );
    let attached = 0;
    for (const game of targets) {
      const ts = releaseTsMatchingDate(statuses.get(game.appid), game.releaseDate);
      if (ts !== undefined) {
        game.releaseTs = ts;
        attached += 1;
      }
    }
    logDebug("upcoming.releaseTs", { targets: targets.length, attached });
  } catch (error) {
    logDebug("upcoming.releaseTs.failed", {
      targets: targets.length,
      error: sanitizeDebugError(error),
    });
  }
}

async function collectUpcomingUncached(
  session: IdentifiedSession,
  today: string,
  apiKeyHash: string
): Promise<UpcomingResult> {
  const collectStart = Date.now();
  const normalizedStoreCc = normalizeSteamStoreCc(session.storeCc);
  let candidates: CandidateBuildResult = emptyCandidateResult();
  candidates.libraryAvailable = Boolean(session.apiKey);

  const wishlistStart = Date.now();
  const ownedStart = Date.now();
  let wishlistItems = 0;
  let ownedCount = 0;
  let wishlistMemoryItems: { appid: number; title?: string }[] = [];
  // Started in parallel with the wishlist/owned fetches; resolved before injection.
  const memoryPromise = readWishlistMemorySnapshot(session.steamId);

  const wishlistPromise = fetchWishlist(session.steamId, normalizedStoreCc)
    .then((wl) => {
      wishlistItems = wl.items.length;
      wishlistMemoryItems = wl.items.map((item) => ({ appid: item.appid, title: item.title }));
      const fromWishlist = initializeCandidatesFromWishlist(wl, normalizedStoreCc);
      candidates = {
        ...candidates,
        ...fromWishlist,
        warnings: [...candidates.warnings, ...fromWishlist.warnings],
        libraryAvailable: candidates.libraryAvailable || fromWishlist.libraryAvailable,
      };
    })
    .catch((error) => {
      logDebug("upcoming.wishlist.failed", {
        hasWishlistKey: Boolean(session.steamId),
        error: sanitizeDebugError(error),
      });
      candidates.wishlistStatus = "unknown";
      candidates.warnings.push("wishlistFailed");
    });

  let ownedPromise: Promise<Awaited<ReturnType<typeof getOwnedGames>> | null>;
  if (session.apiKey) {
    ownedPromise = getOwnedGames(session.steamId, session.apiKey, apiKeyHash)
      .then((owned) => {
        ownedCount = owned.length;
        return owned;
      })
      .catch((error) => {
        logDebug("upcoming.ownedGames.failed", { error: sanitizeDebugError(error) });
        candidates.warnings.push("steamApi");
        return null;
      });
  } else {
    candidates.warnings.push("noApiKey");
    ownedPromise = Promise.resolve(null);
  }

  const earlyCandidates = emptyCandidateResult();
  const earlyStart = Date.now();
  let earlyAppids: number[] = [];
  let earlyDetailsPromise: Promise<Map<number, AppDetails | null>> | null = null;

  const owned = await ownedPromise;
  if (owned) {
    addOwnedCandidates(earlyCandidates, owned, Date.now());
    earlyAppids = selectDetailCandidates(earlyCandidates, today).slice(
      0,
      MAX_EARLY_OWNED_DETAIL_PREFETCH
    );
    if (earlyAppids.length) {
      earlyDetailsPromise = getAppDetails(earlyAppids, {
        concurrency: 3,
        priority: "low",
        storeCc: normalizedStoreCc,
        steamId: session.steamId,
      }).catch((error) => {
        logDebug("upcoming.earlyDetails.failed", {
          requested: earlyAppids.length,
          error: sanitizeDebugError(error),
        });
        return new Map<number, AppDetails | null>();
      });
    }
  }
  logDebug("upcoming.phase.earlyOwned", {
    ms: Date.now() - earlyStart,
    ownedCount,
    apiKeyPresent: Boolean(session.apiKey),
    earlyDetailCandidates: earlyAppids.length,
  });

  await wishlistPromise;
  logDebug("upcoming.phase.wishlist", {
    ms: Date.now() - wishlistStart,
    items: wishlistItems,
  });

  if (owned) {
    addOwnedCandidates(candidates, owned, Date.now());
  }
  logDebug("upcoming.phase.owned", {
    ms: Date.now() - ownedStart,
    ownedCount,
    apiKeyPresent: Boolean(session.apiKey),
  });

  // Wishlist memory: apps seen in the wishlist before that are no longer
  // there. GetOwnedGames never returns DLC, so purchased-but-unreleased DLC
  // can only reach the calendar through this memory. Memory is updated and
  // candidates injected only when the wishlist fetch is reliable
  // (complete/empty); private or failed fetches keep the old snapshot.
  const wishlistMemoryStatus = candidates.wishlistStatus;
  if (wishlistMemoryStatus === "complete" || wishlistMemoryStatus === "empty") {
    const memoryStart = Date.now();
    const nowMs = Date.now();
    const ownedAppids = new Set<number>((owned ?? []).map((g) => g.appid));
    const wishlistAppids = new Set<number>(wishlistMemoryItems.map((item) => item.appid));
    const memory = await memoryPromise;
    await persistWishlistMemory(session.steamId, {
      current: memory,
      wishlistItems: wishlistMemoryItems,
      ownedAppids,
      nowMs,
    });
    const memoryCandidates = resolveWishlistMemoryCandidates(
      memory,
      wishlistAppids,
      ownedAppids,
      nowMs
    );
    const injected = addWishlistMemoryCandidates(candidates, memoryCandidates);
    logDebug("upcoming.wishlistMemory", {
      remembered: memory?.items.length ?? 0,
      resolved: memoryCandidates.length,
      injected,
      ms: Date.now() - memoryStart,
    });
  }

  if (earlyDetailsPromise) {
    const earlyDetailsStart = Date.now();
    const earlyDetails = await earlyDetailsPromise;
    let applied = 0;
    for (const [appid, detail] of earlyDetails) {
      if (!detail) continue;
      candidates.prefetchedAppDetails.set(appid, detail);
      if (candidates.map.has(appid)) {
        applyAppDetails(candidates.map, appid, detail, normalizedStoreCc);
        applied += 1;
      }
    }
    logDebug("upcoming.phase.earlyDetails", {
      requested: earlyAppids.length,
      applied,
      ms: Date.now() - earlyDetailsStart,
    });
  }

  if (!candidates.map.size) {
    logDebug("upcoming.no_candidates", { warnings: candidates.warnings });
    return toUpcomingResult(candidates, []) as UpcomingResult;
  }

  logDebug("upcoming.candidates", {
    mapSize: candidates.map.size,
    warningCount: candidates.warnings.length,
    wishlistShown: candidates.wishlistShown,
    wishlistTotalKnown: candidates.wishlistTotalKnown,
  });

  const detailsStart = Date.now();
  const appids = selectDetailCandidates(candidates, today, normalizedStoreCc);
  const fetchedDetails = await getAppDetails(appids, {
    storeCc: normalizedStoreCc,
    steamId: session.steamId,
  });
  logDebug("upcoming.phase.details", {
    requested: appids.length,
    ms: Date.now() - detailsStart,
  });
  for (const [appid, detail] of fetchedDetails) {
    applyAppDetails(candidates.map, appid, detail, normalizedStoreCc);
  }
  // Wishlist-memory candidates only earn a calendar slot when Steam confirms
  // they are DLC (purchased-but-unreleased DLC is the sole case GetOwnedGames
  // hides); games removed from the wishlist and unconfirmable data are dropped.
  dropNonDlcWishlistMemoryCandidates(candidates.map, candidates.wishlistMemoryAppids);

  applyKnownWishlistDatesAfterDetails(candidates.map.values());
  applyReleaseFilters(candidates.map, today);
  removeUnknownLibraryOnly(candidates.map);
  await attachReleaseTimestamps(candidates.map, normalizedStoreCc);

  const finalResult = toUpcomingResult(candidates, buildUpcomingList(candidates.map));
  logDebug("upcoming.phase.total", {
    ms: Date.now() - collectStart,
    games: finalResult.games.length,
  });
  return finalResult as UpcomingResult;
}

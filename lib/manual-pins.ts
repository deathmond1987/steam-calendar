import "server-only";
import { accountStatsCachePrefix } from "./account-stats-core.ts";
import { cacheGetMany, cacheSet, cacheSetMany, deleteCacheByExactOrPrefix } from "./cache-store";
import { todayISO } from "./calendar.ts";
import { logDebug, sanitizeDebugError } from "./debug";
import { earlyAccessStoreCc } from "./early-access-core.ts";
import { getEarlyAccessStatusBatch } from "./early-access-getitems";
import { releaseTsMatchingDate } from "./early-access-getitems-core.ts";
import {
  MANUAL_CALENDAR_PINS_DELETE_ONE_SQL,
  MANUAL_CALENDAR_PINS_INSERT_SQL,
  MANUAL_CALENDAR_PINS_LIST_SQL,
  buildManualPinGame,
  manualPinEntryFromDetails,
  mergeManualPins,
  parseManualPinInput,
  type ManualPinEntry,
  type ManualPinRow,
} from "./manual-pins-core.ts";
import {
  shouldRemoveKnownReleasedSteamGame,
  shouldRemovePastYearOnlySteamGame,
} from "./release-dates.ts";
import { prepare, runStatement } from "./sqlite";
import { getAppDetails, type AppDetails } from "./steam";
import { MANUAL_PIN_DETAILS_CACHE_PREFIX } from "./steam-core";
import { parseAppid } from "./steam-app.ts";
import { normalizeSteamStoreCc } from "./store-cc";
import type { TzSpec } from "./release-time-core.ts";
import type { IdentifiedSession, UpcomingGame } from "./types";

/**
 * Server side of manual calendar pins: list/add/remove of the pin rows plus
 * resolution of the Steam appdetails that feed the cards (24h cache, same
 * pattern as the manual Early Access details enrichment).
 */
const MANUAL_PIN_DETAILS_TTL_MS = 24 * 60 * 60 * 1000;

export type ManualPinAddError =
  | "invalid_input"
  | "not_found"
  | "no_release_date"
  | "already_released"
  | "failed";

export interface ManualPinAddResult {
  ok: boolean;
  /** Summarized pin, present when ok (so the UI can append it without a refetch). */
  entry?: ManualPinEntry;
  error?: ManualPinAddError;
}

/** What the API/session layer needs to know about the signed-in user. */
export interface ManualPinOwner {
  steamId: string;
  storeCc?: string | null;
}

function manualPinDetailsCacheKey(steamId: string, appid: number): string {
  return `${MANUAL_PIN_DETAILS_CACHE_PREFIX}${steamId}:${appid}`;
}

export async function listManualPins(steamId: string): Promise<ManualPinRow[]> {
  const statement = await prepare(MANUAL_CALENDAR_PINS_LIST_SQL);
  if (!statement) return [];
  try {
    const rows = statement.all(steamId) as { appid?: unknown; created_at?: unknown }[];
    const out: ManualPinRow[] = [];
    for (const row of rows) {
      const appid = parseAppid(row.appid);
      if (appid === undefined) continue;
      out.push({ appid, createdAt: Number(row.created_at) || 0 });
    }
    return out;
  } catch (error) {
    logDebug("manualPins.list_failed", { error: sanitizeDebugError(error) });
    return [];
  }
}

/**
 * Resolves appdetails for pin rows: 24h cache first, then Steam. Transient
 * misses are not cached, so a failed fetch retries on the next feed load.
 */
async function resolvePinDetails(
  steamId: string,
  storeCc: string | undefined,
  rows: readonly ManualPinRow[]
): Promise<Map<number, AppDetails | null>> {
  const detailsByAppid = new Map<number, AppDetails | null>();
  if (rows.length === 0) return detailsByAppid;

  const keyByAppid = new Map(
    rows.map((row) => [row.appid, manualPinDetailsCacheKey(steamId, row.appid)])
  );
  const cached = await cacheGetMany([...keyByAppid.values()]);
  const missingAppids: number[] = [];
  for (const [appid, key] of keyByAppid) {
    if (cached.has(key)) {
      detailsByAppid.set(appid, (cached.get(key) as AppDetails | null) ?? null);
    } else {
      missingAppids.push(appid);
    }
  }
  if (missingAppids.length === 0) return detailsByAppid;

  try {
    const fetched = await getAppDetails(missingAppids, {
      concurrency: 3,
      priority: "low",
      storeCc,
      steamId,
    });
    const cacheEntries: { key: string; value: unknown; ttlMs: number }[] = [];
    for (const appid of missingAppids) {
      const details = fetched.get(appid) ?? null;
      detailsByAppid.set(appid, details);
      if (details !== null) {
        cacheEntries.push({
          key: manualPinDetailsCacheKey(steamId, appid),
          value: details,
          ttlMs: MANUAL_PIN_DETAILS_TTL_MS,
        });
      }
    }
    if (cacheEntries.length > 0) await cacheSetMany(cacheEntries);
  } catch (error) {
    logDebug("manualPins.details_failed", {
      requested: missingAppids.length,
      error: sanitizeDebugError(error),
    });
  }
  return detailsByAppid;
}

/** Pins with their Steam summary, for the settings management list. */
export async function listManualPinEntries(owner: ManualPinOwner): Promise<ManualPinEntry[]> {
  const rows = await listManualPins(owner.steamId);
  if (rows.length === 0) return [];
  const detailsByAppid = await resolvePinDetails(
    owner.steamId,
    normalizeSteamStoreCc(owner.storeCc),
    rows
  );
  return rows.map((row) =>
    manualPinEntryFromDetails(row, detailsByAppid.get(row.appid) ?? null)
  );
}

/**
 * Validates and stores a manual pin. The input may be a bare app id or a Steam
 * store app URL; the app must exist on Steam, have a known (not past) release
 * date, otherwise a clear error code is returned and nothing is stored.
 */
export async function addManualPin(
  owner: ManualPinOwner,
  input: unknown
): Promise<ManualPinAddResult> {
  const appid = parseManualPinInput(input);
  if (appid === undefined) return { ok: false, error: "invalid_input" };

  const storeCc = normalizeSteamStoreCc(owner.storeCc);
  let details: AppDetails | null = null;
  try {
    // refresh: the add must see current data, not a stale negative cache entry.
    const fetched = await getAppDetails([appid], {
      concurrency: 1,
      priority: "low",
      storeCc,
      steamId: owner.steamId,
      refresh: true,
    });
    details = fetched.get(appid) ?? null;
  } catch (error) {
    logDebug("manualPins.add_fetch_failed", { appid, error: sanitizeDebugError(error) });
    return { ok: false, error: "failed" };
  }
  if (details === null) return { ok: false, error: "not_found" };

  const card = buildManualPinGame(appid, details);
  const today = todayISO(null);
  if (!card || card.dateSource === "unknown") {
    return { ok: false, error: "no_release_date" };
  }
  const currentYear = Number(today.slice(0, 4));
  if (
    shouldRemoveKnownReleasedSteamGame(card, today) ||
    shouldRemovePastYearOnlySteamGame(card, currentYear)
  ) {
    return { ok: false, error: "already_released" };
  }

  const createdAt = Date.now();
  const ok = await runStatement(
    MANUAL_CALENDAR_PINS_INSERT_SQL,
    owner.steamId,
    appid,
    createdAt
  );
  if (!ok) return { ok: false, error: "failed" };

  // Warm the 24h details cache so the next feed load needs no refetch, and
  // drop stale account stats (the calendar game set just changed).
  await cacheSet(
    manualPinDetailsCacheKey(owner.steamId, appid),
    details,
    MANUAL_PIN_DETAILS_TTL_MS
  );
  await deleteCacheByExactOrPrefix(accountStatsCachePrefix(owner.steamId));
  logDebug("manualPins.added", { appid });
  return { ok: true, entry: manualPinEntryFromDetails({ appid, createdAt }, details) };
}

export async function removeManualPin(steamId: string, appidInput: unknown): Promise<boolean> {
  const appid = parseAppid(appidInput);
  if (appid === undefined) return false;
  const ok = await runStatement(MANUAL_CALENDAR_PINS_DELETE_ONE_SQL, steamId, appid);
  if (ok) {
    await deleteCacheByExactOrPrefix(`${MANUAL_PIN_DETAILS_CACHE_PREFIX}${steamId}`);
    await deleteCacheByExactOrPrefix(accountStatsCachePrefix(steamId));
    logDebug("manualPins.removed", { appid });
  }
  return ok;
}

/**
 * Attaches exact release moments to pin cards via the same Steam GetItems
 * early-access endpoint the upcoming pipeline uses (attachReleaseTimestamps in
 * upcoming.ts), so pinned cards show the release time like any other card.
 * Best effort: when Steam has no data for an app (common for DLC) the card
 * simply stays without a time badge, and a GetItems outage only costs the
 * badge — the pin itself still merges.
 */
async function attachPinReleaseTimestamps(
  cards: UpcomingGame[],
  storeCc: string | null | undefined
): Promise<void> {
  const targets = cards.filter((card) => card.releaseDate);
  if (targets.length === 0) return;
  try {
    const statuses = await getEarlyAccessStatusBatch(
      targets.map((card) => card.appid),
      earlyAccessStoreCc(storeCc)
    );
    let attached = 0;
    for (const card of targets) {
      const ts = releaseTsMatchingDate(statuses.get(card.appid), card.releaseDate);
      if (ts !== undefined) {
        card.releaseTs = ts;
        attached += 1;
      }
    }
    logDebug("manualPins.releaseTs", { targets: targets.length, attached });
  } catch (error) {
    logDebug("manualPins.releaseTs.failed", {
      targets: targets.length,
      error: sanitizeDebugError(error),
    });
  }
}

/**
 * Merges manual pin cards into the collected calendar (the last step of
 * collectCalendarFeed, outside the SWR upcoming cache, so add/remove shows on
 * the next load without cache invalidation). Pins are skipped when the app is
 * already collected and dropped once released; the pin row itself survives
 * until removed manually. Cards carry the exact release time whenever Steam
 * reports one for the pinned app.
 */
export async function mergeManualPinCards(
  session: IdentifiedSession,
  games: readonly UpcomingGame[],
  tz?: TzSpec | null
): Promise<UpcomingGame[]> {
  const rows = await listManualPins(session.steamId);
  if (rows.length === 0) return [...games];
  const detailsByAppid = await resolvePinDetails(
    session.steamId,
    normalizeSteamStoreCc(session.storeCc),
    rows
  );
  const cards: UpcomingGame[] = [];
  for (const row of rows) {
    const card = buildManualPinGame(row.appid, detailsByAppid.get(row.appid) ?? null);
    if (card) cards.push(card);
  }
  await attachPinReleaseTimestamps(cards, session.storeCc);
  const merged = mergeManualPins(games, cards, todayISO(tz));
  logDebug("manualPins.merged", { pins: rows.length, cards: cards.length });
  return merged;
}
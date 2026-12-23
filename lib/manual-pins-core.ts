import {
  applySteamDateInfo,
  parseSteamDateInfo,
  shouldRemoveKnownReleasedSteamGame,
  shouldRemovePastYearOnlySteamGame,
} from "./release-dates.ts";
import { parseAppid, steamAppUrl } from "./steam-app.ts";
import type { UpcomingGame } from "./types.ts";
import type { AppDetailsLike } from "./upcoming-candidates.ts";

/**
 * Manual calendar pins: a bypass that lets the user add ANY Steam app (game or
 * DLC) to the calendar by app id or store link, even when the normal pipeline
 * cannot see it (purchased-but-unreleased DLC is absent from GetOwnedGames and
 * from the wishlist, so wishlist memory cannot capture it either).
 *
 * The pin row itself is minimal; everything shown on the card (name, cover,
 * date, price, type) is fetched from Steam appdetails at add time and refreshed
 * through a 24h cache. The card follows standard upcoming semantics: it is
 * dropped from the calendar once the release has passed, but the pin record
 * stays until the user removes it manually.
 */
export const MANUAL_CALENDAR_PINS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS manual_calendar_pins (
  steam_id TEXT NOT NULL REFERENCES users(steam_id) ON DELETE CASCADE,
  appid INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (steam_id, appid)
);
`;

export const MANUAL_CALENDAR_PINS_LIST_SQL = `
SELECT appid, created_at
FROM manual_calendar_pins
WHERE steam_id = ?
ORDER BY created_at DESC, appid
`;

/** Re-adding an existing pin is a no-op; the original created_at is kept. */
export const MANUAL_CALENDAR_PINS_INSERT_SQL = `
INSERT OR IGNORE INTO manual_calendar_pins (steam_id, appid, created_at)
VALUES (?, ?, ?)
`;

export const MANUAL_CALENDAR_PINS_DELETE_ONE_SQL = `
DELETE FROM manual_calendar_pins
WHERE steam_id = ? AND appid = ?
`;

const STORE_APP_URL_RE = /store\.steampowered\.com\/app\/(\d+)/;
const DIGITS_RE = /^\d+$/;

/**
 * Accepts a bare app id ("5857750") or a Steam store app URL
 * ("https://store.steampowered.com/app/5857750/Some_Slug/?cc=ru") and returns
 * the app id, or undefined for anything else.
 */
export function parseManualPinInput(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text) return undefined;
  const urlMatch = text.match(STORE_APP_URL_RE);
  const candidate = urlMatch ? urlMatch[1] : text;
  if (!DIGITS_RE.test(candidate)) return undefined;
  return parseAppid(Number(candidate));
}

export interface ManualPinRow {
  appid: number;
  createdAt: number;
}

/** Summary of a pin for the management list in settings. */
export interface ManualPinEntry {
  appid: number;
  createdAt: number;
  name: string;
  headerImage?: string;
  steamType?: string;
  releaseDate: string | null;
}

/**
 * Builds the calendar card for a pinned app from Steam appdetails. The card
 * carries sources: ["library"] like the Early Access manual entries (the
 * GameSource union is intentionally not extended); prices stay hidden for
 * library-sourced cards, matching that convention.
 */
export function buildManualPinGame(
  appid: number,
  details: AppDetailsLike | null | undefined
): UpcomingGame | null {
  if (!details) return null;
  const game: UpcomingGame = {
    appid,
    name: details.name?.trim() || `Steam App ${appid}`,
    headerImage: details.header_image || undefined,
    sources: ["library"],
    releaseDate: null,
    dateSource: "unknown",
    steamUrl: steamAppUrl(appid),
  };
  if (details.type) game.steamType = details.type;
  if (typeof details.is_free === "boolean") game.isFree = details.is_free;
  if (details.developer?.length) game.developer = details.developer.join(", ");
  if (details.publisher?.length) game.publisher = details.publisher.join(", ");
  if (details.genres?.length) {
    game.genres = details.genres.map((g) => g.description).filter(Boolean).slice(0, 6);
  }
  const info = parseSteamDateInfo(details.release_date?.date, false);
  if (info.date || info.year !== null) {
    // demotePlaceholder: a coming-soon year-end date ("2027-12-31") stays a
    // year-only candidate instead of a fake exact date, like the pipeline.
    applySteamDateInfo(game, info, { demotePlaceholder: true });
  }
  if (details.fullgame) {
    const refAppid = parseAppid(details.fullgame.appid);
    if (refAppid !== undefined) {
      game.fullgame = { appid: refAppid, name: details.fullgame.name };
    }
  }
  if (details.price_overview) game.price = details.price_overview;
  return game;
}

/**
 * Adds pin cards on top of the collected calendar: pins whose appid is already
 * collected are skipped (the pipeline version wins), and pins whose release has
 * already passed are dropped (standard upcoming semantics). The pin row itself
 * survives until removed manually.
 */
export function mergeManualPins(
  games: readonly UpcomingGame[],
  pins: readonly UpcomingGame[],
  today: string
): UpcomingGame[] {
  if (pins.length === 0) return [...games];
  const currentYear = Number(today.slice(0, 4));
  const merged = [...games];
  const seen = new Set<number>(merged.map((game) => game.appid));
  for (const pin of pins) {
    if (seen.has(pin.appid)) continue;
    if (shouldRemoveKnownReleasedSteamGame(pin, today)) continue;
    if (shouldRemovePastYearOnlySteamGame(pin, currentYear)) continue;
    seen.add(pin.appid);
    merged.push(pin);
  }
  return merged;
}

/** Summarizes a pin row + appdetails for the settings management list. */
export function manualPinEntryFromDetails(
  row: ManualPinRow,
  details: AppDetailsLike | null | undefined
): ManualPinEntry {
  const entry: ManualPinEntry = {
    appid: row.appid,
    createdAt: row.createdAt,
    name: details?.name?.trim() || `Steam App ${row.appid}`,
    releaseDate: null,
  };
  if (!details) return entry;
  if (details.header_image) entry.headerImage = details.header_image;
  if (details.type) entry.steamType = details.type;
  const info = parseSteamDateInfo(details.release_date?.date, false);
  if (info.date) entry.releaseDate = info.date;
  return entry;
}
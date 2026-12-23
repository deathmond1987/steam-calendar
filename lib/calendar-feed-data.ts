import "server-only";
import { cache } from "react";
import { earlyAccessStoreCc } from "./early-access-core.ts";
import { enrichManualOnlyGames } from "./manual-game-details";
import { mergeManualPinCards } from "./manual-pins";
import { reconcileManualReleaseDates } from "./manual-release-dates";
import { mergeManualReleaseDates } from "./manual-release-dates-core.ts";
import { runWithProxyContext } from "./proxy";
import type { TzSpec } from "./release-time-core.ts";
import { collectUpcoming } from "./upcoming";
import type { IdentifiedSession } from "./types";

async function collectCalendarFeed(session: IdentifiedSession, tz?: TzSpec | null) {
  const collected = await collectUpcoming(session, { tz });
  const manualEntries = await reconcileManualReleaseDates(
    session.steamId,
    earlyAccessStoreCc(session.storeCc)
  );
  const merged = mergeManualReleaseDates(collected.games, manualEntries, tz);
  const enriched = await enrichManualOnlyGames(session, collected.games, merged);
  // Manual pins merge last: their cards are complete from appdetails and must
  // stay outside the SWR upcoming cache so add/remove shows on the next load.
  const games = await mergeManualPinCards(session, enriched, tz);
  return {
    manualEntries,
    result: { ...collected, games },
  };
}

// Shared by the calendar page and CalendarFeed within one render pass; React
// cache() keeps the collection and manual-date reconciliation from running twice.
// Callers that want wall-clock custom times resolved must pass the same tz
// reference so the cache keys match.
export const loadCalendarFeedData = cache(
  async (session: IdentifiedSession, tz?: TzSpec | null) =>
    runWithProxyContext(session.proxyUrl, () => collectCalendarFeed(session, tz))
);

/**
 * Same games-with-manual-dates set without the render cache: the ICS feed
 * route and the bridge push serve Google Calendar, which polls the feed and
 * must see fresh manual release dates on every fetch.
 */
export async function loadCalendarFeedDataUncached(session: IdentifiedSession, tz?: TzSpec | null) {
  return runWithProxyContext(session.proxyUrl, () => collectCalendarFeed(session, tz));
}
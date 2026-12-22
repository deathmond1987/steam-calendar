import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const headerSource = readFileSync(new URL("../components/Header.tsx", import.meta.url), "utf8");
const appHeaderSource = readFileSync(
  new URL("../components/AppHeader.tsx", import.meta.url),
  "utf8"
);
const countdownSource = readFileSync(
  new URL("../components/NextReleaseCountdown.tsx", import.meta.url),
  "utf8"
);

test("the header clock is replaced by the next-release countdown", () => {
  assert.ok(
    !existsSync(new URL("../components/LocalTimeClock.tsx", import.meta.url)),
    "LocalTimeClock.tsx must stay removed"
  );
  assert.ok(!headerSource.includes("LocalTimeClock"));
  assert.ok(headerSource.includes('import { NextReleaseCountdown } from "./NextReleaseCountdown";'));
  assert.ok(headerSource.includes("<NextReleaseCountdown"));
  assert.ok(headerSource.includes("candidates={releaseCandidates ?? []}"));
  assert.ok(headerSource.includes("lang={lang}"));
  // The countdown keeps the centered header slot.
  assert.ok(headerSource.includes("md:absolute md:left-1/2 md:top-1/2"));
  assert.ok(headerSource.includes("md:-translate-x-1/2 md:-translate-y-1/2"));
});

test("AppHeader feeds the countdown from the calendar collection, best-effort", () => {
  assert.ok(appHeaderSource.includes('import { loadCalendarFeedData } from "@/lib/calendar-feed-data";'));
  assert.ok(appHeaderSource.includes('import { nextReleaseCandidates } from "@/lib/release-time-core";'));
  assert.ok(appHeaderSource.includes("loadCalendarFeedData(identifiedSession, tz)"));
  assert.ok(appHeaderSource.includes("nextReleaseCandidates(result.games, tz)"));
  // No Date.now() in the component — the purity rule rejects it there.
  assert.ok(!appHeaderSource.includes("Date.now()"));
  assert.ok(appHeaderSource.includes("releaseCandidates={releaseCandidates}"));
  // A feed failure must not break the header.
  assert.match(appHeaderSource, /try \{\s*const \{ result \} = await loadCalendarFeedData/);
  assert.ok(appHeaderSource.includes("} catch {"));
});

test("NextReleaseCountdown ticks, marks approximate targets and names the game", () => {
  assert.ok(countdownSource.includes('"use client";'));
  assert.ok(countdownSource.includes("subscribeReleaseTime"));
  assert.ok(countdownSource.includes("getReleaseNowSeconds"));
  assert.ok(countdownSource.includes("countdownPartsFull(candidate.targetTs, nowSeconds * 1000, tz ?? null)"));
  assert.ok(countdownSource.includes("formatCountdownFull(parts, lang)"));
  // Approximate (18:00 fallback) targets are prefixed with ~.
  assert.ok(countdownSource.includes('candidate.approximate ? "~" : ""'));
  // Hovering opens a popover card with the header image, name and date; the
  // old text tooltip is gone.
  assert.ok(!countdownSource.includes("title="));
  assert.ok(countdownSource.includes("release-countdown-popover"));
  assert.ok(countdownSource.includes("candidate.headerImage"));
  assert.ok(countdownSource.includes("proxyImageUrl(candidate.headerImage)"));
  assert.ok(countdownSource.includes("release-countdown-popover-name"));
  assert.ok(countdownSource.includes("release-countdown-popover-date"));
  // The countdown text keeps the muted mono styling inside the popover host.
  assert.ok(countdownSource.includes("opacity-80 font-mono tabular-nums"));
  // Rolls over to the next candidate once a release passes; nothing on the server.
  assert.ok(countdownSource.includes("candidates.find((item) => item.targetTs > nowSeconds)"));
  assert.ok(countdownSource.includes("const serverSnapshot = () => null;"));
});

test("the hover card footer pairs the release date with the release time, ~ when approximate", () => {
  // Bottom row: date on the left, time on the right at the same level.
  assert.ok(countdownSource.includes("release-countdown-popover-footer"));
  assert.ok(countdownSource.includes("release-countdown-popover-date"));
  assert.ok(countdownSource.includes("release-countdown-popover-time"));
  // The date reads «day month-name year» (formatDateWithYear), the same
  // wording the game cards use — not the raw ISO date.
  assert.ok(countdownSource.includes('import { formatDateWithYear } from "@/lib/i18n-core";'));
  assert.ok(
    countdownSource.includes("formatDateWithYear(candidate.releaseDate, lang)")
  );
  assert.ok(!countdownSource.includes("{candidate.releaseDate}"));
  // The time is the target moment in the user's zone, rendered exactly like
  // the calendar's ReleaseTimeBadge (formatReleaseTimeAt → "at HH:MM" /
  // "в HHч MMм") in the same yellow; unknown moments (manual dates, early
  // access) keep the ~ prefix like the countdown text.
  assert.ok(
    countdownSource.includes("formatReleaseTimeAt(candidate.targetTs, tz ?? null, lang)")
  );
  assert.ok(countdownSource.includes('candidate.approximate ? "~" : ""'));
  assert.ok(
    countdownSource.includes(
      'release-countdown-popover-time text-yellow-500 dark:text-yellow-400'
    )
  );

  // The header image shrank 1.5x (18.75rem×8.75rem → 12.5rem×5.833rem).
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.ok(css.includes("width: 12.5rem;"));
  assert.ok(css.includes("height: 5.833rem;"));
  assert.ok(!css.includes("width: 18.75rem;"));
  assert.ok(!css.includes("height: 8.75rem;"));
  assert.match(
    css,
    /\.release-countdown-popover-footer \{[\s\S]*?justify-content: space-between;/
  );
  assert.ok(countdownSource.includes('sizes="200px"'));
});
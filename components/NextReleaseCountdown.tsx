"use client";

import { useSyncExternalStore } from "react";
import Image from "next/image";
import { formatDateWithYear } from "@/lib/i18n-core";
import { proxyImageUrl } from "@/lib/image-url";
import {
  countdownPartsFull,
  formatCountdownFull,
  formatReleaseTimeAt,
  type ReleaseCountdownCandidate,
  type TzSpec,
} from "@/lib/release-time-core";
import type { Lang } from "@/lib/types";
import { getReleaseNowSeconds, subscribeReleaseTime } from "./release-time-store";

const serverSnapshot = () => null;

/**
 * Header countdown to the nearest upcoming release with an exact date. Ticks
 * every second and rolls over to the next candidate once a release passes;
 * renders nothing on the server or when no future release is left. Hovering
 * the counter opens a card below it with the game header image (shrunk
 * 1.5x: 12.5rem × 5.833rem), name and a footer row: release date on the
 * left as «day month-name year» (formatDateWithYear, same as the game
 * cards), release time on the right — same yellow + «at HH:MM» wording as
 * the calendar's ReleaseTimeBadge, prefixed with ~ when the exact moment
 * is unknown (manual dates, early access) and the target is the 18:00
 * local fallback. Text-only when the game has no header image.
 */
export function NextReleaseCountdown({
  candidates,
  tz,
  lang,
  className,
}: {
  candidates: readonly ReleaseCountdownCandidate[];
  tz?: TzSpec | null;
  lang: Lang;
  className?: string;
}) {
  const nowSeconds = useSyncExternalStore(
    subscribeReleaseTime,
    getReleaseNowSeconds,
    serverSnapshot
  );
  if (nowSeconds === null || candidates.length === 0) return null;
  const candidate = candidates.find((item) => item.targetTs > nowSeconds);
  if (!candidate) return null;
  const parts = countdownPartsFull(candidate.targetTs, nowSeconds * 1000, tz ?? null);
  if (!parts) return null;
  const text = `${candidate.approximate ? "~" : ""}${formatCountdownFull(parts, lang)}`;
  return (
    <span className={className ? `${className} release-countdown` : "release-countdown"}>
      <span className="opacity-80 font-mono tabular-nums">{text}</span>
      <span className="release-countdown-popover">
        {candidate.headerImage ? (
          <span className="release-countdown-popover-media">
            <Image
              src={proxyImageUrl(candidate.headerImage)}
              alt=""
              fill
              unoptimized
              sizes="200px"
              style={{ objectFit: "cover" }}
            />
          </span>
        ) : null}
        <span className="release-countdown-popover-name">{candidate.name}</span>
        <span className="release-countdown-popover-footer">
          <span className="release-countdown-popover-date">
            {formatDateWithYear(candidate.releaseDate, lang)}
          </span>
          <span className="release-countdown-popover-time text-yellow-500 dark:text-yellow-400">
            {candidate.approximate ? "~" : ""}
            {formatReleaseTimeAt(candidate.targetTs, tz ?? null, lang)}
          </span>
        </span>
      </span>
    </span>
  );
}
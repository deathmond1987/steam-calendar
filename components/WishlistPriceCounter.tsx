"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Lang } from "@/lib/types";
import type { WishlistTotalResponse } from "@/lib/wishlist-total";
import { Spinner } from "./Spinner";
import { WishlistDiscountsModal } from "./WishlistDiscountsModal";
import {
  buildWishlistCounterStatus,
  isForcedWishlistRefreshFailure,
  type WishlistCounterLabels,
} from "./wishlist-counter-status";

function mergeTotalResponse(
  current: WishlistTotalResponse | null,
  incoming: WishlistTotalResponse | null
): WishlistTotalResponse | null {
  if (incoming?.ready && typeof incoming.totalCents === "number") return incoming;
  if (current?.ready && typeof current.totalCents === "number") return current;
  if (current?.reason === "wishlist_private" || current?.reason === "wishlist_hidden") return current;
  return incoming ?? current;
}

export function WishlistPriceCounter({
  lang,
  signedIn,
  labels,
  refreshKey,
  initialTotal,
}: {
  lang: Lang;
  signedIn: boolean;
  labels: WishlistCounterLabels;
  refreshKey?: string;
  initialTotal?: WishlistTotalResponse;
}) {
  const pathname = usePathname();
  const initialTotalReady = initialTotal?.ready === true;
  const [total, setTotal] = useState<WishlistTotalResponse | null>(initialTotal ?? null);
  const [discountsOpen, setDiscountsOpen] = useState(false);
  const [pending, setPending] = useState(Boolean(signedIn && !initialTotal?.ready));
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const loadIdRef = useRef(0);
  const inFlightRef = useRef(false);
  const pendingForceRef = useRef(false);
  const requestKey = `${pathname ?? ""}|${refreshKey ?? ""}`;

  const loadTotal = useCallback(
    async ({ force = false }: { force?: boolean } = {}) => {
      if (!signedIn) return;
      if (inFlightRef.current) {
        if (force) {
          pendingForceRef.current = true;
          setRefreshing(true);
          setRefreshFailed(false);
        }
        return;
      }
      const id = ++loadIdRef.current;
      inFlightRef.current = true;
      if (force) {
        setRefreshing(true);
        setRefreshFailed(false);
      } else {
        setPending(true);
      }

      try {
        const params = new URLSearchParams({ k: requestKey });
        if (force) params.set("refresh", "1");

        const response = await fetch(`/api/wishlist-total?${params.toString()}`, {
          cache: "no-store",
        });
        const data = (await response.json()) as WishlistTotalResponse;
        if (id !== loadIdRef.current) return;

        if (force) {
          setRefreshFailed(isForcedWishlistRefreshFailure(response.ok, data));
        }

        if (response.ok) {
          setTotal((current) => mergeTotalResponse(current, data));
          if (data?.reason && data.reason !== "wishlist_fetch_in_progress" && data.reason !== "not_cached") {
            setPending(false);
          } else if (!data?.ready) {
            setPending(true);
          } else {
            setPending(false);
          }
        } else {
          setPending(false);
        }
      } catch {
        if (id === loadIdRef.current) {
          setPending(false);
          if (force) setRefreshFailed(true);
        }
      } finally {
        if (id === loadIdRef.current) {
          inFlightRef.current = false;
          if (force) setRefreshing(false);
          if (pendingForceRef.current) {
            pendingForceRef.current = false;
            void loadTotalRef.current?.({ force: true });
          }
        }
      }
    },
    [requestKey, signedIn]
  );

  const loadTotalRef = useRef(loadTotal);

  useEffect(() => {
    loadTotalRef.current = loadTotal;
  }, [loadTotal]);

  const hasTotal = total != null;
  const totalReady = total?.ready;
  const totalReason = total?.reason;

  useEffect(() => {
    if (!signedIn || initialTotalReady) return;
    const timeout = setTimeout(() => {
      void loadTotalRef.current?.({});
    }, 0);
    return () => {
      clearTimeout(timeout);
      loadIdRef.current += 1;
      inFlightRef.current = false;
      pendingForceRef.current = false;
    };
  }, [signedIn, initialTotalReady]);

  useEffect(() => {
    if (!signedIn || refreshing || totalReady) return;
    if (totalReason === "wishlist_private" || totalReason === "wishlist_hidden") return;
    const shouldPoll =
      pending ||
      !hasTotal ||
      totalReason === "wishlist_fetch_in_progress" ||
      totalReason === "not_cached";
    if (!shouldPoll) return;

    const interval = setInterval(() => {
      void loadTotalRef.current?.({});
    }, 2500);

    return () => clearInterval(interval);
  }, [
    hasTotal,
    pending,
    refreshing,
    signedIn,
    totalReason,
    totalReady,
  ]);

  if (!signedIn) return null;

  const status = buildWishlistCounterStatus(total, pending, refreshing, labels);
  const { discountTotalCents, hasDiscount, items } = status;

  // The inline spinner is only shown when there is nothing to buy yet —
  // including a forced refresh over an already-ready zero, where
  // `status.isWorking` is false. With priced items the refresh indicator
  // lives inside the modal instead. It sits to the left of the label so
  // the "label: value" pair never shifts while refreshing.
  const showInlineSpinner = (pending || refreshing) && items.length === 0;
  const statusSpinner = showInlineSpinner ? <Spinner /> : null;

  const statusContent = (
    <span className="inline-flex items-center gap-1" aria-live="polite">
      {statusSpinner}
      <span className={hasDiscount ? "text-emerald-700 dark:text-emerald-400" : "opacity-70"}>
        {labels.label}:
      </span>
      <span className="font-semibold">{status.value}</span>
    </span>
  );

  if (items.length > 0) {
    return (
      <>
        <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap">
          <button
            type="button"
            onClick={() => {
              setDiscountsOpen(true);
              void loadTotal({ force: true });
            }}
            title={`${labels.label}: ${status.value}`}
            aria-label={`${labels.label}: ${status.value}`}
            aria-haspopup="dialog"
            className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-xs whitespace-nowrap hover:bg-zinc-200 dark:hover:bg-zinc-800"
          >
            {statusContent}
          </button>
        </span>
        {discountsOpen ? (
          <WishlistDiscountsModal
            lang={lang}
            items={items}
            totalSavingsCents={discountTotalCents ?? 0}
            currency={total?.currency}
            refreshing={refreshing}
            refreshingLabel={labels.refreshing}
            refreshFailed={refreshFailed}
            refreshFailedLabel={labels.refreshFailed}
            onClose={() => setDiscountsOpen(false)}
          />
        ) : null}
      </>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap">
      <button
        type="button"
        onClick={() => {
          void loadTotal({ force: true });
        }}
        title={`${labels.label}: ${status.value}`}
        aria-label={`${labels.label}: ${status.value}`}
        className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-xs whitespace-nowrap hover:bg-zinc-200 dark:hover:bg-zinc-800"
      >
        {statusContent}
      </button>
    </span>
  );
}
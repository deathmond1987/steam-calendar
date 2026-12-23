import "server-only";
import { cacheGet, cacheSet } from "./cache-store";
import { logDebug, sanitizeDebugError } from "./debug";
import {
  WISHLIST_MEMORY_CACHE_TTL_MS,
  parseWishlistMemorySnapshot,
  pruneWishlistMemorySnapshot,
  recordWishlistMemoryAppids,
  wishlistMemoryCacheKey,
  type WishlistMemorySnapshot,
} from "./wishlist-memory-core.ts";

const EMPTY_SNAPSHOT: WishlistMemorySnapshot = { v: 1, updatedAt: 0, items: [] };

/** Read the persisted wishlist memory snapshot; undefined when absent or corrupted. */
export async function readWishlistMemorySnapshot(
  steamId: string
): Promise<WishlistMemorySnapshot | undefined> {
  try {
    const raw = await cacheGet<unknown>(wishlistMemoryCacheKey(steamId));
    return parseWishlistMemorySnapshot(raw);
  } catch (error) {
    logDebug("wishlistMemory.read_failed", {
      error: sanitizeDebugError(error),
    });
    return undefined;
  }
}

export interface PersistWishlistMemoryParams {
  current: WishlistMemorySnapshot | undefined;
  /** Items from the fresh (reliable) wishlist fetch. */
  wishlistItems: { appid: number; title?: string }[];
  ownedAppids: Set<number>;
  nowMs: number;
}

/**
 * Merge the fresh wishlist into the snapshot, prune purchased/stale entries and
 * persist. Skips the write when nothing changed so steady-state builds stay free.
 */
export async function persistWishlistMemory(
  steamId: string,
  params: PersistWishlistMemoryParams
): Promise<void> {
  const key = wishlistMemoryCacheKey(steamId);
  const current = params.current ?? EMPTY_SNAPSHOT;
  const merged = recordWishlistMemoryAppids(current, params.wishlistItems, params.nowMs);
  const pruned = pruneWishlistMemorySnapshot(merged, params.ownedAppids, params.nowMs);

  // merge/prune возвращают исходный объект, когда ничего не изменилось.
  if (pruned === current) return;

  try {
    // Объект, а не JSON-строка: cacheSet сериализует сам.
    await cacheSet(key, pruned, WISHLIST_MEMORY_CACHE_TTL_MS);
    logDebug("wishlistMemory.persisted", {
      items: pruned.items.length,
    });
  } catch (error) {
    logDebug("wishlistMemory.persist_failed", {
      error: sanitizeDebugError(error),
    });
  }
}
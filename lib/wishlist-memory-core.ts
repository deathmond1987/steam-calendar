export const WISHLIST_MEMORY_CACHE_PREFIX = "wishlistMemory:v1:";
/** Hard expiry for the memory snapshot cache row; the snapshot is rewritten on every reliable fetch. */
export const WISHLIST_MEMORY_CACHE_TTL_MS = 365 * 24 * 60 * 60 * 1000;
/**
 * Entries older than this are dropped: the app was uninstalled or the user
 * stopped following the game, and keeping it forever would resurrect stale rows.
 */
export const WISHLIST_MEMORY_RETENTION_DAYS = 90;
const WISHLIST_MEMORY_SNAPSHOT_VERSION = 1;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface WishlistMemoryItem {
  appid: number;
  name?: string;
  /** Timestamp of the last fetch where the appid was present in the wishlist. */
  seenAt: number;
}

export interface WishlistMemorySnapshot {
  v: number;
  updatedAt: number;
  items: WishlistMemoryItem[];
}

/** Minimal candidate shape produced from memory; the pipeline turns it into a ScratchGame. */
export interface WishlistMemoryCandidate {
  appid: number;
  name?: string;
}

export function wishlistMemoryCacheKey(steamId: string): string {
  return `${WISHLIST_MEMORY_CACHE_PREFIX}${steamId}`;
}

/**
 * Build a snapshot object from wishlist items. Returns the object (not JSON):
 * cache-store serializes values itself, so callers must NOT pre-stringify or
 * the row ends up double-encoded and unreadable by parseWishlistMemorySnapshot.
 */
export function buildWishlistMemorySnapshot(
  items: { appid: number; title?: string }[],
  nowMs: number
): WishlistMemorySnapshot {
  return {
    v: WISHLIST_MEMORY_SNAPSHOT_VERSION,
    updatedAt: nowMs,
    items: items
      .filter((item) => Number.isSafeInteger(item.appid) && item.appid > 0)
      .map((item) => ({
        appid: item.appid,
        ...(item.title ? { name: item.title } : {}),
        seenAt: nowMs,
      })),
  };
}

function isAppid(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function parseWishlistMemorySnapshot(raw: unknown): WishlistMemorySnapshot | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (record.v !== WISHLIST_MEMORY_SNAPSHOT_VERSION) return undefined;
  if (typeof record.updatedAt !== "number" || !Number.isFinite(record.updatedAt)) return undefined;
  if (!Array.isArray(record.items)) return undefined;

  const items: WishlistMemoryItem[] = [];
  for (const entry of record.items) {
    if (typeof entry !== "object" || entry === null) continue;
    const item = entry as Record<string, unknown>;
    if (!isAppid(item.appid)) continue;
    if (typeof item.seenAt !== "number" || !Number.isFinite(item.seenAt)) continue;
    items.push({
      appid: item.appid,
      ...(typeof item.name === "string" && item.name ? { name: item.name } : {}),
      seenAt: item.seenAt,
    });
  }

  return {
    v: WISHLIST_MEMORY_SNAPSHOT_VERSION,
    updatedAt: record.updatedAt,
    items,
  };
}

/**
 * Merge a fresh wishlist fetch into the memory snapshot.
 * Existing entries keep their appid; name and sighting time are refreshed.
 * Returns the same object when nothing changed so callers can skip the write.
 */
export function recordWishlistMemoryAppids(
  snapshot: WishlistMemorySnapshot,
  wishlistItems: { appid: number; title?: string }[],
  nowMs: number
): WishlistMemorySnapshot {
  const items = new Map<number, WishlistMemoryItem>();
  for (const entry of snapshot.items) items.set(entry.appid, entry);

  let changed = false;
  for (const item of wishlistItems) {
    if (!isAppid(item.appid)) continue;
    const existing = items.get(item.appid);
    const name = item.title || existing?.name;
    if (existing && existing.seenAt === nowMs && existing.name === name) continue;
    items.set(item.appid, {
      appid: item.appid,
      ...(name ? { name } : {}),
      seenAt: nowMs,
    });
    changed = true;
  }

  if (!changed) return snapshot;
  return {
    v: WISHLIST_MEMORY_SNAPSHOT_VERSION,
    updatedAt: nowMs,
    items: Array.from(items.values()),
  };
}

/**
 * Drop entries that must not linger: purchased games (now reported by
 * GetOwnedGames and handled through the owned pipeline) and entries not seen
 * in the wishlist for longer than the retention window. Entries that are
 * currently in the wishlist are kept on purpose — memory exists precisely to
 * notice when they disappear later (purchased-but-unreleased DLC).
 */
export function pruneWishlistMemorySnapshot(
  snapshot: WishlistMemorySnapshot,
  ownedAppids: Set<number>,
  nowMs: number
): WishlistMemorySnapshot {
  const cutoff = nowMs - WISHLIST_MEMORY_RETENTION_DAYS * MS_PER_DAY;
  const items = snapshot.items.filter(
    (entry) => !ownedAppids.has(entry.appid) && entry.seenAt >= cutoff
  );
  if (items.length === snapshot.items.length) return snapshot;
  return {
    v: WISHLIST_MEMORY_SNAPSHOT_VERSION,
    updatedAt: nowMs,
    items,
  };
}

/**
 * Build candidates from memory for appids that are no longer in the wishlist
 * but were seen there before (purchased-but-unreleased DLC is the main case).
 * Excludes appids present in the fresh wishlist and in the owned library;
 * stale entries are filtered by sighting age.
 */
export function resolveWishlistMemoryCandidates(
  snapshot: WishlistMemorySnapshot | undefined,
  wishlistAppids: Set<number>,
  ownedAppids?: Set<number>,
  nowMs = Date.now()
): WishlistMemoryCandidate[] {
  if (!snapshot || snapshot.items.length === 0) return [];
  const cutoff = nowMs - WISHLIST_MEMORY_RETENTION_DAYS * MS_PER_DAY;
  const candidates: WishlistMemoryCandidate[] = [];
  for (const entry of snapshot.items) {
    if (wishlistAppids.has(entry.appid)) continue;
    if (ownedAppids?.has(entry.appid)) continue;
    if (entry.seenAt < cutoff) continue;
    candidates.push({
      appid: entry.appid,
      ...(entry.name ? { name: entry.name } : {}),
    });
  }
  return candidates;
}
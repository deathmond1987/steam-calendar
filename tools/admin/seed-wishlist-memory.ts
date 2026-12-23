/**
 * Admin tool: seed or inspect the per-user wishlist memory snapshot.
 *
 * The wishlist memory (lib/wishlist-memory-core.ts) remembers appids that were
 * seen in the user's wishlist so purchased-but-unreleased DLC (which GetOwnedGames
 * never returns and which disappears from the wishlist after purchase) stays in
 * the calendar. Apps purchased before the memory feature was deployed have no
 * snapshot entry; seed them here once and the next calendar build picks them up.
 *
 * Usage:
 *   node --experimental-strip-types tools/admin/seed-wishlist-memory.ts \
 *     --db <sqlitePath> --steam <steamId> list
 *   node --experimental-strip-types tools/admin/seed-wishlist-memory.ts \
 *     --db <sqlitePath> --steam <steamId> seed --appid <appid> [--name <name>] [--appid <appid> --name <name> ...]
 *
 * The tool writes the same cache_entries row the app writes (key
 * "wishlistMemory:v1:<steamId>"), so it is safe to run while the app is up.
 */
import { DatabaseSync } from "node:sqlite";
import {
  WISHLIST_MEMORY_CACHE_TTL_MS,
  parseWishlistMemorySnapshot,
  recordWishlistMemoryAppids,
  wishlistMemoryCacheKey,
  type WishlistMemorySnapshot,
} from "../../lib/wishlist-memory-core.ts";

const EMPTY_SNAPSHOT: WishlistMemorySnapshot = { v: 1, updatedAt: 0, items: [] };

interface Args {
  db?: string;
  steam?: string;
  command?: "list" | "seed";
  appids: { appid: number; name?: string }[];
}

function parseArgs(argv: string[]): Args {
  const args: Args = { appids: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--db") {
      args.db = argv[i + 1];
      i += 1;
    } else if (arg === "--steam") {
      args.steam = argv[i + 1];
      i += 1;
    } else if (arg === "list" || arg === "seed") {
      args.command = arg;
    } else if (arg === "--appid") {
      const value = Number(argv[i + 1]);
      if (!Number.isSafeInteger(value) || value <= 0) {
        throw new Error(`--appid expects a positive integer, got: ${argv[i + 1]}`);
      }
      args.appids.push({ appid: value });
      i += 1;
    } else if (arg === "--name") {
      const last = args.appids[args.appids.length - 1];
      if (!last) throw new Error("--name must follow an --appid");
      last.name = argv[i + 1];
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (!args.db || !args.steam || !args.command) {
    throw new Error("Missing required arguments: --db <path>, --steam <steamId>, command list|seed");
  }
  if (args.command === "seed" && args.appids.length === 0) {
    throw new Error("seed requires at least one --appid");
  }

  const db = new DatabaseSync(args.db);
  try {
    const key = wishlistMemoryCacheKey(args.steam);
    const nowMs = Date.now();

    const row = db
      .prepare("SELECT value FROM cache_entries WHERE key = ? AND expires_at > ?")
      .get(key, nowMs) as { value?: string } | undefined;
    const current = row?.value ? parseWishlistMemorySnapshot(JSON.parse(row.value)) : undefined;
    const base = current ?? EMPTY_SNAPSHOT;

    if (args.command === "list") {
      console.log(`key: ${key}`);
      console.log(`updatedAt: ${base.updatedAt ? new Date(base.updatedAt).toISOString() : "(empty)"}`);
      console.log(`items: ${base.items.length}`);
      for (const item of base.items) {
        console.log(`  ${item.appid}\t${new Date(item.seenAt).toISOString()}\t${item.name ?? ""}`);
      }
      return;
    }

    const merged = recordWishlistMemoryAppids(
      base,
      args.appids.map((entry) => ({ appid: entry.appid, title: entry.name })),
      nowMs
    );

    db.prepare(
      `INSERT INTO cache_entries (key, value, expires_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`
    ).run(
      key,
      // Raw SQL, в отличие от cacheSet: сериализация на нас.
      JSON.stringify(merged),
      nowMs + WISHLIST_MEMORY_CACHE_TTL_MS,
      nowMs
    );

    console.log(`Seeded ${args.appids.length} appid(s) into ${key}.`);
    console.log(`Snapshot now holds ${merged.items.length} item(s).`);
    for (const entry of args.appids) {
      console.log(`  + ${entry.appid}${entry.name ? ` (${entry.name})` : ""}`);
    }
    console.log("The next calendar build will pick them up automatically.");
  } finally {
    db.close();
  }
}

main();
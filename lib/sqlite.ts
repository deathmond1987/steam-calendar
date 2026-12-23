import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { logDebug, sanitizeDebugError } from "./debug";
import {
  MANUAL_RELEASE_DATES_TABLE_SQL,
} from "./manual-release-dates-core.ts";
import { EARLY_ACCESS_BLACKLIST_TABLE_SQL } from "./early-access-core.ts";
import { MANUAL_CALENDAR_PINS_TABLE_SQL } from "./manual-pins-core.ts";

const DB_FILE =
  process.env.DB_SQLITE_PATH ||
  process.env.CACHE_SQLITE_PATH ||
  path.join(process.cwd(), "data", "steam-calendar.sqlite");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cache_entries (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cache_entries_expires_at_idx ON cache_entries (expires_at);

CREATE TABLE IF NOT EXISTS users (
  steam_id TEXT PRIMARY KEY,
  display_name TEXT,
  avatar TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_settings (
  steam_id TEXT PRIMARY KEY REFERENCES users(steam_id) ON DELETE CASCADE,
  steam_api_key_cipher TEXT,
  store_cc TEXT,
  proxy_url_cipher TEXT,
  calendar_view TEXT,
  lang TEXT,
  experimental_calendar_bg INTEGER,
  calendar_card_scale INTEGER,
  calendar_bg_blur INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  steam_id TEXT NOT NULL REFERENCES users(steam_id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_steam_id_idx ON sessions (steam_id);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS calendar_feeds (
  token_hash TEXT PRIMARY KEY,
  steam_id TEXT NOT NULL REFERENCES users(steam_id) ON DELETE CASCADE,
  token_cipher TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS calendar_feeds_steam_id_idx ON calendar_feeds (steam_id);

CREATE TABLE IF NOT EXISTS homepage_api_tokens (
  token_hash TEXT PRIMARY KEY,
  steam_id TEXT NOT NULL REFERENCES users(steam_id) ON DELETE CASCADE,
  token_cipher TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS homepage_api_tokens_steam_id_idx ON homepage_api_tokens (steam_id);

CREATE TABLE IF NOT EXISTS bridge_deployments (
  steam_id TEXT PRIMARY KEY REFERENCES users(steam_id) ON DELETE CASCADE,
  bridge_url TEXT NOT NULL,
  key_cipher TEXT NOT NULL,
  ssh_host TEXT NOT NULL,
  ssh_port INTEGER NOT NULL DEFAULT 22,
  ssh_user TEXT NOT NULL,
  ssh_key_cipher TEXT NOT NULL,
  host_key_fingerprint TEXT,
  remote_dir TEXT NOT NULL,
  image_tag TEXT NOT NULL,
  deployed_at INTEGER NOT NULL,
  last_hash TEXT,
  last_push_at INTEGER,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS bridge_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  steam_id TEXT NOT NULL REFERENCES users(steam_id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  message TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bridge_events_steam_id_idx ON bridge_events (steam_id, id);

${EARLY_ACCESS_BLACKLIST_TABLE_SQL}
${MANUAL_RELEASE_DATES_TABLE_SQL}
${MANUAL_CALENDAR_PINS_TABLE_SQL}
`;

const DB_RETRY_BASE_MS = 5_000;
const DB_RETRY_MAX_MS = 300_000;

let dbPromise: Promise<DatabaseSync | undefined> | undefined;
let nextDbRetryAt = 0;
let dbFailureCount = 0;
let dbDownLogged = false;
const statementCache = new Map<string, StatementSync>();

interface ColumnInfoRow {
  name?: string;
}

function migrateUserSettings(db: DatabaseSync): void {
  const columns = db.prepare("PRAGMA table_info(user_settings)").all() as ColumnInfoRow[];
  if (!columns.some((column) => column.name === "store_cc")) {
    db.exec("ALTER TABLE user_settings ADD COLUMN store_cc TEXT");
  }
  if (!columns.some((column) => column.name === "experimental_calendar_bg")) {
    db.exec("ALTER TABLE user_settings ADD COLUMN experimental_calendar_bg INTEGER");
  }
  if (!columns.some((column) => column.name === "calendar_card_scale")) {
    db.exec("ALTER TABLE user_settings ADD COLUMN calendar_card_scale INTEGER");
  }
  if (!columns.some((column) => column.name === "calendar_bg_blur")) {
    db.exec("ALTER TABLE user_settings ADD COLUMN calendar_bg_blur INTEGER");
  }
  if (!columns.some((column) => column.name === "proxy_url_cipher")) {
    db.exec("ALTER TABLE user_settings ADD COLUMN proxy_url_cipher TEXT");
  }
  if (!columns.some((column) => column.name === "tz_offset_minutes")) {
    db.exec("ALTER TABLE user_settings ADD COLUMN tz_offset_minutes INTEGER");
  }
  if (columns.some((column) => column.name === "experimental_early_access")) {
    db.exec("ALTER TABLE user_settings DROP COLUMN experimental_early_access");
  }
}

function migrateManualReleaseDates(db: DatabaseSync): void {
  const columns = db.prepare("PRAGMA table_info(manual_release_dates)").all() as ColumnInfoRow[];
  if (columns.length === 0) return;
  if (!columns.some((column) => column.name === "release_time")) {
    db.exec("ALTER TABLE manual_release_dates ADD COLUMN release_time TEXT");
  }
}

/** Drops tables left over by the retired catalog-search Early Access builder. */
function dropLegacyEarlyAccessTables(db: DatabaseSync): void {
  db.exec(`
    DROP TABLE IF EXISTS early_access_appids;
    DROP TABLE IF EXISTS early_access_experimental_appids;
    DROP TABLE IF EXISTS early_access_catalog_state;
    DROP TABLE IF EXISTS early_access_negative_appids;
  `);
}

async function openDb(): Promise<DatabaseSync | undefined> {
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const dir = path.dirname(DB_FILE);
    if (dir) mkdirSync(dir, { recursive: true });

    const db = new DatabaseSync(DB_FILE);
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec("PRAGMA temp_store = MEMORY");
    db.exec("PRAGMA cache_size = -20000");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(SCHEMA);
    migrateUserSettings(db);
    migrateManualReleaseDates(db);
    dropLegacyEarlyAccessTables(db);

    return db;
  } catch (error) {
    logDebug("sqlite.open.failed", {
      path: DB_FILE,
      error: sanitizeDebugError(error),
    });
    return undefined;
  }
}

export function dbRetryDelayMs(failures: number): number {
  return Math.min(DB_RETRY_BASE_MS * 2 ** Math.max(0, failures - 1), DB_RETRY_MAX_MS);
}

export async function getDb(): Promise<DatabaseSync | undefined> {
  if (dbPromise) return dbPromise;
  if (Date.now() < nextDbRetryAt) return undefined;

  dbPromise = openDb();
  const db = await dbPromise;
  if (db) {
    dbFailureCount = 0;
    nextDbRetryAt = 0;
    if (dbDownLogged) {
      dbDownLogged = false;
      logDebug("sqlite.open.recovered", { path: DB_FILE });
    }
    return db;
  }

  dbFailureCount += 1;
  nextDbRetryAt = Date.now() + dbRetryDelayMs(dbFailureCount);
  dbPromise = undefined;
  dbDownLogged = true;
  return undefined;
}

/** Runs fn inside a single write transaction; no-op wrapper if the DB is unavailable. */
export async function withTransaction<T>(fn: (db: DatabaseSync) => T): Promise<T | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback failures
    }
    logDebug("sqlite.transaction.failed", { error: sanitizeDebugError(error) });
    return undefined;
  }
}

export async function prepare(sql: string): Promise<StatementSync | undefined> {
  const cached = statementCache.get(sql);
  if (cached) return cached;

  const db = await getDb();
  if (!db) return undefined;

  try {
    const statement = db.prepare(sql);
    statementCache.set(sql, statement);
    return statement;
  } catch (error) {
    logDebug("sqlite.prepare.failed", { error: sanitizeDebugError(error) });
    return undefined;
  }
}

export async function runStatement(sql: string, ...args: unknown[]): Promise<boolean> {
  try {
    const statement = await prepare(sql);
    if (!statement) return false;
    statement.run(...args);
    return true;
  } catch (error) {
    logDebug("sqlite.run.failed", { error: sanitizeDebugError(error) });
    return false;
  }
}

export async function getStatementRow<T>(
  sql: string,
  ...args: unknown[]
): Promise<T | undefined> {
  try {
    const statement = await prepare(sql);
    if (!statement) return undefined;
    return statement.get(...args) as T | undefined;
  } catch (error) {
    logDebug("sqlite.get.failed", { error: sanitizeDebugError(error) });
    return undefined;
  }
}

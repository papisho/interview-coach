import "server-only";
import { createClient, type Client, type InValue } from "@libsql/client";
import { mkdirSync } from "node:fs";
import path from "node:path";

// Local dev: SQLite file in .data/. Production: Turso/libSQL via env vars
// (DATABASE_URL/DATABASE_AUTH_TOKEN or the Vercel integration's TURSO_* names).

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS mastery (
    key TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    score REAL NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_practiced INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at INTEGER NOT NULL,
    source TEXT NOT NULL,
    scope TEXT NOT NULL,
    topic_key TEXT NOT NULL,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    score REAL NOT NULL,
    grade_json TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS attempts_scope ON attempts(scope, created_at)`,
  `CREATE TABLE IF NOT EXISTS lesson_progress (
    project TEXT NOT NULL,
    unit_id TEXT NOT NULL,
    status TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (project, unit_id)
  )`,
  `CREATE TABLE IF NOT EXISTS generated (
    cache_key TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    topic_key TEXT NOT NULL,
    front TEXT NOT NULL,
    back TEXT NOT NULL,
    source TEXT NOT NULL,
    fsrs_json TEXT NOT NULL,
    due INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS cards_due ON cards(scope, due)`,
  `CREATE TABLE IF NOT EXISTS card_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id TEXT NOT NULL,
    rating INTEGER NOT NULL,
    reviewed_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS interviews (
    id TEXT PRIMARY KEY,
    project TEXT NOT NULL,
    mode TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    finished_at INTEGER,
    state_json TEXT NOT NULL,
    scorecard_json TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS ai_questions (
    id TEXT PRIMARY KEY,
    level TEXT NOT NULL,
    q TEXT NOT NULL,
    model_answer TEXT NOT NULL,
    tie_in TEXT,
    topic TEXT NOT NULL,
    difficulty INTEGER NOT NULL,
    source TEXT NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0,
    in_set INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS target_role (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    jd TEXT NOT NULL,
    analysis_json TEXT,
    resume_text TEXT,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS study_documents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    locator TEXT NOT NULL UNIQUE,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
];

let client: Client | null = null;
let ready: Promise<void> | null = null;

function makeClient(): Client {
  const url = process.env.DATABASE_URL || process.env.TURSO_DATABASE_URL;
  const authToken = process.env.DATABASE_AUTH_TOKEN || process.env.TURSO_AUTH_TOKEN;
  if (url) return createClient({ url, authToken });
  if (process.env.VERCEL) {
    throw new Error("DATABASE_URL is required on Vercel (local SQLite cannot persist there).");
  }
  const dir = path.join(process.cwd(), ".data");
  mkdirSync(dir, { recursive: true });
  return createClient({ url: `file:${path.join(dir, "coach.db").replace(/\\/g, "/")}` });
}

export async function db(): Promise<Client> {
  if (!client) client = makeClient();
  if (!ready) {
    const c = client;
    ready = (async () => {
      await c.batch(SCHEMA, "write");
      const info = await c.execute("PRAGMA table_info(target_role)");
      const hasResume = info.rows.some((row) => String((row as { name?: string }).name) === "resume_text");
      if (!hasResume) await c.execute("ALTER TABLE target_role ADD COLUMN resume_text TEXT");
    })();
    ready.catch(() => {
      ready = null;
    });
  }
  await ready;
  return client;
}

export async function all<T>(sql: string, args: InValue[] = []): Promise<T[]> {
  const c = await db();
  const r = await c.execute({ sql, args });
  return r.rows as unknown as T[];
}

export async function one<T>(sql: string, args: InValue[] = []): Promise<T | null> {
  const rows = await all<T>(sql, args);
  return rows[0] ?? null;
}

export async function run(sql: string, args: InValue[] = []): Promise<void> {
  const c = await db();
  await c.execute({ sql, args });
}

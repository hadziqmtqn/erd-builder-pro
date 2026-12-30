import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import type { D1Like, Env } from './env';

// D1 runs SQLite, so the real schema and statements run here against an in-memory database.
export function sqliteEnv(settings: Partial<Env> = {}): { env: Env; rows: (table: string) => unknown[] } {
  const db = new Database(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const DB: D1Like = {
    prepare: (query) => ({
      bind: (...values) => ({
        first: async <T>() => (db.prepare(query).get(...values) as T) ?? null,
        all: async <T>() => ({ results: db.prepare(query).all(...values) as T[] }),
      }),
    }),
  };
  const env: Env = {
    DB,
    LIMITER: { limit: async () => ({ success: true }) },
    USAGE_LIMITER: { limit: async () => ({ success: true }) },
    TELEGRAM_BOT_TOKEN: 'bot-token',
    TELEGRAM_CHAT_ID: 'chat-id',
    USAGE_READ_TOKEN: 'read-token',
    ...settings,
  };
  return { env, rows: (table) => db.prepare(`SELECT * FROM ${table}`).all() };
}

export const limitReached = { limit: async () => ({ success: false }) };

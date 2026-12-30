/** The part of the D1 binding this Worker uses; a plain SQLite shim satisfies it in tests. */
export interface D1Like {
  prepare(query: string): {
    bind(...values: unknown[]): {
      first<T>(): Promise<T | null>;
      all<T>(): Promise<{ results: T[] }>;
    };
  };
}

/** Cloudflare rate limiting binding; when it is missing the Worker does not limit. */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Like;
  /** Desktop error reports. */
  LIMITER?: RateLimiter;
  /** Weekly device counts, apart from LIMITER so they never use up the limit of the error reports. */
  USAGE_LIMITER?: RateLimiter;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  /** Without this secret nobody can read the device counts. */
  USAGE_READ_TOKEN?: string;
}

export interface Context {
  waitUntil(promise: Promise<unknown>): void;
}

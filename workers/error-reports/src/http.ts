import type { RateLimiter } from './env';

const MAX_BODY_BYTES = 2048;
const MAX_VERSION_LENGTH = 32;
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}

export function isAppVersion(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_VERSION_LENGTH && VERSION.test(value);
}

/** The object when it has exactly these fields, otherwise null. */
export function withExactFields(value: unknown, fields: string[]): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== fields.length || !fields.every((field) => keys.includes(field))) return null;
  return value as Record<string, unknown>;
}

/** Reads a small JSON body from an app, or says with which status and error to refuse it. */
export async function readReport<T>(
  request: Request,
  limiter: RateLimiter | undefined,
  parse: (value: unknown) => T | null,
): Promise<{ report: T } | { status: number; error: string }> {
  // The address is only a rate-limit key; it is never stored.
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (limiter && !(await limiter.limit({ key: ip })).success) return { status: 429, error: 'rate_limited' };

  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY_BYTES) return { status: 413, error: 'too_large' };
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return { status: 413, error: 'too_large' };
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { status: 400, error: 'invalid_report' };
  }
  const report = parse(body);
  return report ? { report } : { status: 400, error: 'invalid_report' };
}

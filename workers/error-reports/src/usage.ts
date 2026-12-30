// Weekly device counts of Desktop and CLI (OPS-018). Contract: erd-builder-pro-architecture contracts/usage-count.md.
// Stores only totals per week. Nothing here sends a Telegram message, and no answer has a CORS header:
// the local server of the app sends the counts and the SaaS server reads them, never a browser.
import type { D1Like, Env } from './env';
import { isAppVersion, json, readReport, withExactFields } from './http';
import { isoWeek, weeksBefore } from './iso-week';

export interface UsageReport {
  app: 'desktop' | 'cli';
  app_version: string;
  os: 'windows' | 'macos' | 'linux';
  new_install: boolean;
}

const FIELDS = ['app', 'app_version', 'os', 'new_install'];
const APPS = ['desktop', 'cli'];
const OS = ['windows', 'macos', 'linux'];
// Anyone can send made-up versions; past this many rows a version without a row counts as "other".
const MAX_COMBINATIONS_PER_WEEK = 500;
const DEFAULT_WEEKS = 12;
const MAX_WEEKS = 104;

/** Returns the report when it has exactly the allowed fields and values, otherwise null. */
export function parseUsage(value: unknown): UsageReport | null {
  const body = withExactFields(value, FIELDS);
  if (!body) return null;
  const { app, app_version, os, new_install } = body;
  if (typeof app !== 'string' || !APPS.includes(app)) return null;
  if (!isAppVersion(app_version)) return null;
  if (typeof os !== 'string' || !OS.includes(os)) return null;
  if (typeof new_install !== 'boolean') return null;
  return body as unknown as UsageReport;
}

/** Adds one to this week's row. One statement, so two counts at the same moment cannot both pass the cap. */
async function count(db: D1Like, week: string, report: UsageReport): Promise<void> {
  await db
    .prepare(
      `WITH report (week, app, app_version, os, new_install) AS (VALUES (?, ?, ?, ?, ?))
       INSERT INTO weekly_usage (week, app, app_version, os, active, new_installs)
       SELECT r.week, r.app,
         CASE
           WHEN EXISTS (
             SELECT 1 FROM weekly_usage w
             WHERE w.week = r.week AND w.app = r.app AND w.app_version = r.app_version AND w.os = r.os
           ) THEN r.app_version
           WHEN (SELECT COUNT(*) FROM weekly_usage w WHERE w.week = r.week) < ? THEN r.app_version
           ELSE 'other'
         END,
         r.os, 1, r.new_install
       FROM report r WHERE true
       ON CONFLICT (week, app, app_version, os)
       DO UPDATE SET active = active + 1, new_installs = new_installs + excluded.new_installs
       RETURNING active`,
    )
    .bind(week, report.app, report.app_version, report.os, report.new_install ? 1 : 0, MAX_COMBINATIONS_PER_WEEK)
    .first();
}

export async function receiveUsage(request: Request, env: Env, now: Date): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  const result = await readReport(request, env.USAGE_LIMITER, parseUsage);
  if ('error' in result) return json(result.status, { error: result.error });
  await count(env.DB, isoWeek(now), result.report);
  return json(202, { status: 'accepted' });
}

/** Compares digests of equal length byte by byte, so the time taken tells nothing about the token. */
async function sameToken(given: string, expected: string): Promise<boolean> {
  const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

async function mayRead(request: Request, env: Env): Promise<boolean> {
  const given = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!given || !env.USAGE_READ_TOKEN) return false;
  return sameToken(given, env.USAGE_READ_TOKEN);
}

/** The number of weeks asked for, or null when it is not a whole number from 1 to 104. */
function weeksAsked(url: URL): number | null {
  const text = url.searchParams.get('weeks');
  if (text === null) return DEFAULT_WEEKS;
  const weeks = /^\d{1,3}$/.test(text) ? Number(text) : 0;
  return weeks >= 1 && weeks <= MAX_WEEKS ? weeks : null;
}

export async function readUsage(request: Request, env: Env, now: Date): Promise<Response> {
  if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' });
  if (!(await mayRead(request, env))) return json(401, { error: 'unauthorized' });
  const asked = weeksAsked(new URL(request.url));
  if (asked === null) return json(400, { error: 'invalid_weeks' });

  // The current week is one of the weeks asked for.
  const first = isoWeek(weeksBefore(now, asked - 1));
  const [weeks, totals] = await Promise.all([
    env.DB.prepare(
      `SELECT week, app, app_version, os, active, new_installs FROM weekly_usage
       WHERE week >= ? ORDER BY week, app, app_version, os`,
    ).bind(first).all(),
    env.DB.prepare('SELECT app, os, SUM(new_installs) AS new_installs FROM weekly_usage GROUP BY app, os ORDER BY app, os').bind().all(),
  ]);
  return json(200, { weeks: weeks.results, totals: totals.results });
}

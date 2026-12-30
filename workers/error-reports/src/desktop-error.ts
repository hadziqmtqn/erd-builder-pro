// Desktop error reports (OPS-010). Contract: erd-builder-pro-architecture contracts/desktop-error-report.md.
// Stores only daily counts and tells the owner on Telegram the first time a combination shows up that day.
import type { Context, D1Like, Env } from './env';
import { isAppVersion, json, readReport, withExactFields } from './http';

export interface DesktopErrorReport {
  app_version: string;
  os: 'macos' | 'windows' | 'linux';
  arch: 'x86_64' | 'aarch64' | 'x86' | 'arm';
  event: 'server-failed' | 'server-stopped' | 'update-failed';
  step: 'spawn' | 'exit' | 'timeout' | 'download' | 'install';
  exit_code: number | null;
}

// The rate limit is loose, so fake versions could still make many "new" combinations; cap the alerts.
const MAX_ALERTS_PER_DAY = 20;
const FIELDS = ['app_version', 'os', 'arch', 'event', 'step', 'exit_code'];
const OS = ['macos', 'windows', 'linux'];
const ARCH = ['x86_64', 'aarch64', 'x86', 'arm'];
const STEPS: Record<string, string[]> = {
  'server-failed': ['spawn', 'exit', 'timeout'],
  'server-stopped': ['exit'],
  'update-failed': ['download', 'install'],
};
/** The Desktop window sends the report itself, so the browser in it asks for these. */
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

/** Returns the report when it has exactly the allowed fields and values, otherwise null. */
export function parseReport(value: unknown): DesktopErrorReport | null {
  const body = withExactFields(value, FIELDS);
  if (!body) return null;
  const { app_version, os, arch, event, step, exit_code } = body;
  if (!isAppVersion(app_version)) return null;
  if (typeof os !== 'string' || !OS.includes(os)) return null;
  if (typeof arch !== 'string' || !ARCH.includes(arch)) return null;
  if (typeof event !== 'string' || typeof step !== 'string' || !STEPS[event]?.includes(step)) return null;
  // Windows exit codes are unsigned 32-bit (0xC0000005); Unix signals arrive as 128 + signal.
  if (exit_code !== null && (!Number.isInteger(exit_code) || (exit_code as number) < -2147483648 || (exit_code as number) > 4294967295)) return null;
  return body as unknown as DesktopErrorReport;
}

/** Adds one to today's count for this combination and returns the new count. */
async function count(db: D1Like, day: string, report: DesktopErrorReport): Promise<number> {
  const row = await db
    .prepare(
      `INSERT INTO daily_reports (day, app_version, os, arch, event, step, exit_code, count)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT (day, app_version, os, arch, event, step, exit_code) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(day, report.app_version, report.os, report.arch, report.event, report.step, report.exit_code === null ? '' : String(report.exit_code))
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/** How many combinations have shown up on this day, the new one included. */
async function combinations(db: D1Like, day: string): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM daily_reports WHERE day = ?').bind(day).first<{ n: number }>();
  return row?.n ?? 0;
}

export function telegramText(day: string, report: DesktopErrorReport): string {
  const code = report.exit_code === null ? '' : ` · code ${report.exit_code}`;
  return [
    'ERD Builder Pro Desktop · new error report',
    `${report.app_version} · ${report.os} ${report.arch}`,
    `${report.event} · ${report.step}${code}`,
    `First report on ${day} (UTC)`,
  ].join('\n');
}

async function notify(env: Env, text: string): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }),
  });
  if (!response.ok) console.error('Telegram sendMessage failed', response.status);
}

export async function receiveDesktopError(request: Request, env: Env, ctx: Context, now: Date): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, CORS);
  const result = await readReport(request, env.LIMITER, parseReport);
  if ('error' in result) return json(result.status, { error: result.error }, CORS);
  const { report } = result;

  const day = now.toISOString().slice(0, 10);
  if ((await count(env.DB, day, report)) === 1) {
    const seen = await combinations(env.DB, day);
    if (seen <= MAX_ALERTS_PER_DAY) ctx.waitUntil(notify(env, telegramText(day, report)));
    else if (seen === MAX_ALERTS_PER_DAY + 1) {
      ctx.waitUntil(notify(env, `ERD Builder Pro Desktop · more than ${MAX_ALERTS_PER_DAY} new error combinations on ${day} (UTC). No more alerts today; the reports are still counted in D1.`));
    }
  }
  return json(202, { status: 'accepted' }, CORS);
}

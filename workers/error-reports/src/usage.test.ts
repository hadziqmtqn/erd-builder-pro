import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from './env';
import { handle } from './index';
import { limitReached, sqliteEnv } from './test-env';

const BASE = 'https://reports.erdbuilderpro.com/v1/usage';
const usage = { app: 'desktop', app_version: '3.6.0', os: 'windows', new_install: true };
const ctx = { waitUntil: () => { throw new Error('Device counts do no work after the answer'); } };

function post(env: Env, body: unknown, day = '2027-01-13T08:00:00Z', headers: Record<string, string> = {}) {
  const request = new Request(BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return handle(request, env, ctx, new Date(day));
}

function read(env: Env, query = '', authorization: string | null = 'Bearer read-token', day = '2027-01-13T08:00:00Z') {
  const headers: Record<string, string> = authorization === null ? {} : { Authorization: authorization };
  return handle(new Request(`${BASE}/weekly${query}`, { headers }), env, ctx, new Date(day));
}

const corsHeaders = (response: Response) => [...response.headers.keys()].filter((name) => name.startsWith('access-control-'));

describe('Weekly device counts (OPS-018)', () => {
  const telegram = vi.fn();
  beforeEach(() => {
    telegram.mockReset();
    vi.stubGlobal('fetch', telegram);
  });
  afterEach(() => {
    expect(telegram).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('keeps one row per week and combination, with new installs counted apart', async () => {
    const { env, rows } = sqliteEnv();
    const first = await post(env, usage);
    expect(first.status).toBe(202);
    expect(await first.json()).toEqual({ status: 'accepted' });
    await post(env, { ...usage, new_install: false });
    await post(env, { ...usage, app: 'cli', os: 'linux', app_version: '3.6.0-rc.1', new_install: false });
    await post(env, usage, '2027-01-18T00:00:00Z');
    expect(rows('weekly_usage')).toEqual([
      { week: '2027-W02', app: 'desktop', app_version: '3.6.0', os: 'windows', active: 2, new_installs: 1 },
      { week: '2027-W02', app: 'cli', app_version: '3.6.0-rc.1', os: 'linux', active: 1, new_installs: 0 },
      { week: '2027-W03', app: 'desktop', app_version: '3.6.0', os: 'windows', active: 1, new_installs: 1 },
    ]);
    expect(rows('daily_reports')).toEqual([]);
  });

  it('puts both sides of 1 January in the same week', async () => {
    const { env, rows } = sqliteEnv();
    await post(env, usage, '2026-12-31T23:59:59Z');
    await post(env, usage, '2027-01-01T00:00:00Z');
    await post(env, usage, '2027-01-04T00:00:00Z');
    expect(rows('weekly_usage')).toMatchObject([{ week: '2026-W53', active: 2 }, { week: '2027-W01', active: 1 }]);
  });

  it('refuses anything outside the contract and stores nothing', async () => {
    const { env, rows } = sqliteEnv();
    const { new_install: _, ...withoutNewInstall } = usage;
    for (const body of [
      { ...usage, device_id: 'abc' },
      { ...usage, week: '2027-W02' },
      withoutNewInstall,
      { ...usage, app: 'web' },
      { ...usage, os: 'freebsd' },
      { ...usage, app_version: 'other' },
      { ...usage, app_version: '3.6' },
      { ...usage, app_version: '3.6.0-'.padEnd(33, 'x') },
      { ...usage, new_install: 1 },
      { ...usage, new_install: 'true' },
      [usage],
      'null',
      'not json',
      '',
    ]) {
      const response = await post(env, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await response.json()).toEqual({ error: 'invalid_report' });
    }
    for (const response of [
      await post(env, { ...usage, app_version: '3.6.0-'.padEnd(3000, 'x') }),
      await post(env, usage, undefined, { 'Content-Length': '2049' }),
    ]) {
      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({ error: 'too_large' });
    }
    expect(rows('weekly_usage')).toEqual([]);
  });

  it('has its own limit per address, apart from the error reports', async () => {
    const full = sqliteEnv({ USAGE_LIMITER: limitReached });
    const refused = await post(full.env, usage);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: 'rate_limited' });
    expect(full.rows('weekly_usage')).toEqual([]);

    const limit = vi.fn(async () => ({ success: true }));
    const { env } = sqliteEnv({ LIMITER: limitReached, USAGE_LIMITER: { limit } });
    expect((await post(env, usage, undefined, { 'CF-Connecting-IP': '203.0.113.7' })).status).toBe(202);
    expect(limit.mock.calls).toEqual([[{ key: '203.0.113.7' }]]);
  });

  it('counts a version without a row as "other" once a week has 500 combinations', async () => {
    const { env, rows } = sqliteEnv();
    const versions = () => (rows('weekly_usage') as { week: string; app_version: string; active: number }[]);
    for (let patch = 0; patch < 499; patch++) await post(env, { ...usage, app_version: `9.9.${patch}` });
    await post(env, usage);
    expect(versions()).toHaveLength(500);
    expect(versions().some((row) => row.app_version === 'other')).toBe(false);

    expect((await post(env, { ...usage, app_version: '9.9.500' })).status).toBe(202);
    await post(env, { ...usage, app_version: '9.9.501', new_install: false });
    // The same version on another OS has no row yet either.
    await post(env, { ...usage, os: 'linux' });
    await post(env, usage);
    expect(versions()).toHaveLength(502);
    expect(versions().filter((row) => ['other', '3.6.0'].includes(row.app_version))).toEqual([
      { week: '2027-W02', app: 'desktop', app_version: '3.6.0', os: 'windows', active: 2, new_installs: 2 },
      { week: '2027-W02', app: 'desktop', app_version: 'other', os: 'windows', active: 2, new_installs: 1 },
      { week: '2027-W02', app: 'desktop', app_version: 'other', os: 'linux', active: 1, new_installs: 1 },
    ]);

    // The next week starts with room again.
    await post(env, { ...usage, app_version: '9.9.501' }, '2027-01-18T00:00:00Z');
    expect(versions().at(-1)).toMatchObject({ week: '2027-W03', app_version: '9.9.501', active: 1 });
  });

  it('gives the asked weeks, the current one included, and the totals of every week', async () => {
    const { env } = sqliteEnv();
    await post(env, usage, '2026-10-21T08:00:00Z');
    await post(env, usage, '2026-12-30T08:00:00Z');
    await post(env, { ...usage, new_install: false }, '2027-01-13T08:00:00Z');
    await post(env, { ...usage, app: 'cli', os: 'macos', new_install: false }, '2027-01-13T08:00:00Z');

    const answer = async (query: string) => (await read(env, query)).json() as Promise<{ weeks: { week: string }[]; totals: unknown[] }>;
    expect(await answer('?weeks=3')).toEqual({
      weeks: [
        { week: '2026-W53', app: 'desktop', app_version: '3.6.0', os: 'windows', active: 1, new_installs: 1 },
        { week: '2027-W02', app: 'cli', app_version: '3.6.0', os: 'macos', active: 1, new_installs: 0 },
        { week: '2027-W02', app: 'desktop', app_version: '3.6.0', os: 'windows', active: 1, new_installs: 0 },
      ],
      totals: [
        { app: 'cli', os: 'macos', new_installs: 0 },
        { app: 'desktop', os: 'windows', new_installs: 2 },
      ],
    });
    expect((await answer('?weeks=1')).weeks.map((row) => row.week)).toEqual(['2027-W02', '2027-W02']);
    // The default of 12 weeks starts at 2026-W44, one week after the oldest count.
    expect((await answer('')).weeks[0].week).toBe('2026-W53');
    expect((await answer('?weeks=13')).weeks[0].week).toBe('2026-W43');
    expect((await answer('?weeks=104')).weeks).toHaveLength(4);
  });

  it('answers an empty table with empty lists', async () => {
    expect(await (await read(sqliteEnv().env)).json()).toEqual({ weeks: [], totals: [] });
  });

  it('refuses a number of weeks outside 1 to 104', async () => {
    const { env } = sqliteEnv();
    for (const weeks of ['0', '105', '-1', '1.5', 'all', '']) {
      const response = await read(env, `?weeks=${weeks}`);
      expect(response.status, weeks).toBe(400);
      expect(await response.json()).toEqual({ error: 'invalid_weeks' });
    }
  });

  it('answers 401 without the right token, also when the secret is not set', async () => {
    const { env } = sqliteEnv();
    for (const authorization of [null, '', 'Bearer', 'Bearer wrong', 'Bearer read-token2', 'Bearer read-toke', 'read-token', 'Basic read-token']) {
      const response = await read(env, '?weeks=0', authorization);
      expect(response.status, String(authorization)).toBe(401);
      expect(await response.json()).toEqual({ error: 'unauthorized' });
      expect(corsHeaders(response)).toEqual([]);
    }
    for (const secret of [undefined, '']) {
      const { env: unset } = sqliteEnv({ USAGE_READ_TOKEN: secret });
      for (const authorization of [null, 'Bearer', 'Bearer ', 'Bearer undefined', 'Bearer read-token']) {
        expect((await read(unset, '', authorization)).status, String(authorization)).toBe(401);
      }
    }
  });

  it('sends no CORS header and answers no preflight', async () => {
    const { env } = sqliteEnv();
    const allowed = await read(env);
    expect(allowed.status).toBe(200);
    expect(corsHeaders(allowed)).toEqual([]);
    for (const path of ['', '/weekly']) {
      const preflight = await handle(new Request(BASE + path, { method: 'OPTIONS' }), env, ctx);
      expect(preflight.status).toBe(405);
      expect(corsHeaders(preflight)).toEqual([]);
    }
    expect((await handle(new Request(BASE), env, ctx)).status).toBe(405);
    expect((await handle(new Request(`${BASE}/weekly`, { method: 'POST' }), env, ctx)).status).toBe(405);
  });
});

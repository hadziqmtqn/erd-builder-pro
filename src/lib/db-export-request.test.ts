import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ apiFetch }));

import { exportRequest } from './db-export-request';

const limited = (seconds?: string) => new Response('{}', { status: 429, headers: seconds ? { 'Retry-After': seconds } : {} });

describe('exportRequest', () => {
  beforeEach(() => { vi.useFakeTimers(); apiFetch.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it('waits as long as the API asks and sends the same request again', async () => {
    apiFetch.mockResolvedValueOnce(limited('3')).mockResolvedValueOnce(limited()).mockResolvedValueOnce(new Response('{"ok":true}'));
    const waits: number[] = [];
    const answer = exportRequest('/records', { table: 'users' }, new AbortController().signal, seconds => waits.push(seconds));
    await vi.advanceTimersByTimeAsync(2_900);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await (await answer).json()).toEqual({ ok: true });
    expect(waits).toEqual([3, 10]);
    expect(apiFetch.mock.calls.map(([url, init]) => [url, init.body])).toEqual(Array(3).fill(['/records', '{"table":"users"}']));
  });

  it('gives any other failure back at once, and stops waiting when the export is cancelled', async () => {
    apiFetch.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    expect((await exportRequest('/records', {}, new AbortController().signal, () => {})).status).toBe(500);

    apiFetch.mockResolvedValue(limited('60'));
    const controller = new AbortController();
    const answer = exportRequest('/records', {}, controller.signal, () => queueMicrotask(() => controller.abort()));
    await expect(answer).rejects.toThrow('Aborted');
  });
});

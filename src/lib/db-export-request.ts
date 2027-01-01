import { apiFetch } from './api';

const MAX_RATE_LIMIT_RETRIES = 20;

/**
 * Asks the DB Client API for a part of an export. The API allows 200 requests per minute per IP and a page is 200 rows,
 * so a big table gets a 429 halfway: wait for the window to reopen and ask again instead of losing the whole export.
 */
export async function exportRequest(url: string, body: object, signal: AbortSignal, onWait: (seconds: number) => void): Promise<Response> {
  for (let retries = 0; ; retries += 1) {
    const res = await apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    if (res.status !== 429 || retries === MAX_RATE_LIMIT_RETRIES) return res;
    const seconds = Math.min(Math.max(Number(res.headers.get('Retry-After')) || 10, 1), 60);
    onWait(seconds);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, seconds * 1000);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
    });
  }
}

import { CORS, receiveDesktopError } from './desktop-error';
import type { Context, Env } from './env';
import { json } from './http';
import { readUsage, receiveUsage } from './usage';

// The test of the Desktop updater checks its reports with this.
export { parseReport } from './desktop-error';

export async function handle(request: Request, env: Env, ctx: Context, now = new Date()): Promise<Response> {
  switch (new URL(request.url).pathname) {
    case '/v1/desktop-error':
      return receiveDesktopError(request, env, ctx, now);
    case '/v1/usage':
      return receiveUsage(request, env, now);
    case '/v1/usage/weekly':
      return readUsage(request, env, now);
    default:
      return json(404, { error: 'not_found' }, CORS);
  }
}

export default {
  fetch: (request: Request, env: Env, ctx: Context) => handle(request, env, ctx),
};

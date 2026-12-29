import type { NextFunction, Request, RequestHandler, Response } from "express";
import { logger } from "./logger.js";

/** Where Tauri serves the page of the Desktop window: the first on macOS and Linux, the second on Windows (`useHttpsScheme: false`). */
const DESKTOP_WINDOW = ["tauri://localhost", "http://tauri.localhost"];
const THIS_COMPUTER = ["localhost", "127.0.0.1"];

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * The addresses that Desktop and CLI answer (BUG-218). This runs before every route.
 *
 * - `Host` has to name this computer.
 * - `Origin` has to be the Desktop window or this server. Programs such as curl send none and stay allowed.
 * - An image or a link sends no `Origin` either, but browsers mark it with `Sec-Fetch-Site`. Those get the page of the
 *   app and stored images, which the Desktop window shows with `<img>`.
 *
 * `allowedOrigins` (CORS_ORIGINS) adds addresses to both `Host` and `Origin`.
 */
export function onlyOwnPages(allowedOrigins: string[]): RequestHandler {
  const hostnames = [...THIS_COMPUTER, ...allowedOrigins.flatMap(origin => parseUrl(origin)?.hostname ?? [])];
  const origins = [...DESKTOP_WINDOW, ...allowedOrigins];

  const isOwnOrigin = (origin: string, host: URL) => {
    if (origins.includes(origin)) return true;
    const page = parseUrl(origin);
    if (!page || !/^https?:$/.test(page.protocol) || !THIS_COMPUTER.includes(page.hostname)) return false;
    // In development Vite serves the page on another port than the API.
    return page.port === host.port || process.env.NODE_ENV !== "production";
  };

  return (req: Request, res: Response, next: NextFunction) => {
    const { host: hostHeader, origin } = req.headers;
    const host = parseUrl(`http://${hostHeader}`);
    const fromOtherPage = ["cross-site", "same-site"].includes(String(req.headers["sec-fetch-site"]));
    const isPrivatePath = /^\/api(?!\/serve\/)/i.test(req.path);

    if (host && hostnames.includes(host.hostname) && (origin ? isOwnOrigin(origin, host) : !(fromOtherPage && isPrivatePath))) {
      return next();
    }
    logger.warn({ host: hostHeader, origin }, "Refused a request from another address. CORS_ORIGINS can allow it.");
    res.status(403).json({ error: "This address cannot use the app. Open the app on localhost." });
  };
}

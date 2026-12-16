import { createHmac, timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { isSsoAuthMode } from "./config.js";
import { prisma } from "./prisma.js";
import { logger } from "./logger.js";

/**
 * Cloud–SaaS account match (CLD-012, contracts/cloud-account-match.md). SaaS writes a same-site
 * HttpOnly hint cookie `v1.<nonce>.<mac>`; Cloud checks the MAC against the SSO subject of its own
 * session. This is not authorization: it only holds writes while the browser is signed in to a
 * different SaaS account, so data never lands in the wrong account by mistake.
 */
export type AccountMatch = "unknown" | "match" | "mismatch";

export const ACCOUNT_MISMATCH_BODY = {
  error: "This browser is signed in to a different ERDBPro account.",
  code: "ACCOUNT_MISMATCH",
} as const;

const HINT_PATTERN = /^v1\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// Paths that must keep working while mismatched, so the user can always leave this state (§4).
const EXEMPT_PATHS = new Set(["/api/logout", "/api/control-plane/events", "/api/account-match/continue", "/api/log/update"]);

function hintConfig() {
  const key = process.env.ACCOUNT_HINT_KEY?.trim() || "";
  const domain = process.env.ACCOUNT_HINT_COOKIE_DOMAIN?.trim() || "";
  const name = process.env.ACCOUNT_HINT_COOKIE_NAME?.trim() || "erdbpro_account_hint";
  return { key, name, enabled: Boolean(key && domain) && isSsoAuthMode() };
}

export function accountHintEnabled(): boolean {
  return hintConfig().enabled;
}

/** The hint cookie as sent, or undefined when the feature is off or the cookie is absent. */
export function readAccountHint(req: Request): string | undefined {
  const config = hintConfig();
  if (!config.enabled) return undefined;
  const value = req.cookies?.[config.name];
  return typeof value === "string" && value ? value : undefined;
}

/** Pure status rule from §3; `ack` is the cookie value the user chose to continue with. */
export function accountMatchStatus(hint: string | undefined, ssoSubject: string | null | undefined, ack?: string | null): AccountMatch {
  const { key, enabled } = hintConfig();
  if (!enabled || !hint || !ssoSubject) return "unknown";
  const parsed = HINT_PATTERN.exec(hint);
  if (!parsed) return "unknown";
  const expected = createHmac("sha256", key).update(`v1|${parsed[1]}|${ssoSubject}`).digest();
  const given = Buffer.from(parsed[2], "base64url");
  if (given.length === expected.length && timingSafeEqual(given, expected)) return "match";
  return ack && ack === hint ? "match" : "mismatch";
}

async function sessionIdentity(token: string): Promise<{ ssoSubject: string | null; ack: string | null } | null> {
  const row = await (prisma as any)?.session.findFirst({
    where: { token },
    select: { accountHintAck: true, user: { select: { ssoSubject: true } } },
  });
  if (!row) return null;
  return { ssoSubject: row.user?.ssoSubject ?? null, ack: row.accountHintAck ?? null };
}

/** Status for the current request's Cloud session; never throws, falls back to `unknown`. */
export async function accountMatchFor(req: Request): Promise<AccountMatch> {
  const hint = readAccountHint(req);
  const token = req.cookies?.token as string | undefined;
  if (!hint || !token) return "unknown";
  try {
    const identity = await sessionIdentity(token);
    return identity ? accountMatchStatus(hint, identity.ssoSubject, identity.ack) : "unknown";
  } catch (err: any) {
    logger.warn({ err: err?.message }, "Account match check failed; treating as unknown");
    return "unknown";
  }
}

/** Rejects document writes with 409 ACCOUNT_MISMATCH while a different SaaS account is signed in. */
export async function accountMatchGuard(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!WRITE_METHODS.has(req.method) || !readAccountHint(req)) return next();
  const path = req.originalUrl.split("?")[0];
  if (EXEMPT_PATHS.has(path) || path.startsWith("/api/sso/")) return next();
  if ((await accountMatchFor(req)) === "mismatch") {
    res.status(409).json(ACCOUNT_MISMATCH_BODY);
    return;
  }
  next();
}

/** POST /api/account-match/continue: keep working as the Cloud account for this cookie value. */
export async function continueAsCloudAccount(req: Request, res: Response): Promise<void> {
  const token = req.cookies?.token as string | undefined;
  if (!token || !isSsoAuthMode()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const identity = await sessionIdentity(token).catch(() => null);
  if (!identity) {
    res.status(401).json({ error: "Invalid session" });
    return;
  }
  const hint = readAccountHint(req);
  if (hint && accountMatchStatus(hint, identity.ssoSubject) === "mismatch") {
    await (prisma as any).session.updateMany({ where: { token }, data: { accountHintAck: hint } });
    res.json({ account_match: "match" });
    return;
  }
  res.json({ account_match: accountMatchStatus(hint, identity.ssoSubject, identity.ack) });
}

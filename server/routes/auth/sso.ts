import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { getSsoConfig, isSsoAuthMode } from "../../lib/config.js";
import { createSession, hashPassword, verifyPassword } from "../../lib/desktop-auth.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { retryOnConflict } from "../../lib/transaction-conflict.js";
import { parseSsoWorkspaces, syncSsoWorkspaces, type SsoWorkspace } from "./sso-workspaces.js";

const STATE_COOKIE = "erdbpro_sso_state";
const VERIFIER_COOKIE = "erdbpro_sso_verifier";
const LINK_TOKEN_COOKIE = "erdbpro_sso_link_token";

type RemoteAccount = { id: string; email: string; name?: string | null };
type RemoteIdentity = RemoteAccount & { workspaces: SsoWorkspace[] };
type RemoteIdentityResponse = {
  user?: { id?: string; email?: string; name?: string | null };
  workspaces?: unknown;
  error?: { code?: string; message?: string };
};
type LocalIdentity = { id: string; email: string; ssoSubject?: string | null; ssoEmail?: string | null };
export type SsoAccountAction = "create" | "login" | "link" | "conflict";

export class SsoIdentityError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

function base64Url(value: Buffer): string {
  return value.toString("base64url");
}

export function ssoStorageEmail(subject: string): string {
  return `${subject}@sso.erdbpro.invalid`;
}

export function resolveSsoAccountAction(
  subjectUser: LocalIdentity | null,
  emailUser: LocalIdentity | null,
  remote: RemoteAccount,
): SsoAccountAction {
  if (!subjectUser && !emailUser) return "create";
  if (subjectUser?.id === emailUser?.id || (subjectUser && !emailUser)) return "login";
  if (!subjectUser && emailUser) return "link";
  const syntheticOwner = subjectUser?.email === ssoStorageEmail(remote.id)
    && subjectUser.ssoEmail?.toLowerCase() === remote.email.toLowerCase();
  return syntheticOwner ? "link" : "conflict";
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/api/sso",
    maxAge: 10 * 60 * 1000,
  };
}

function linkCookieOptions() {
  return { ...cookieOptions(), maxAge: 15 * 60 * 1000 };
}

function clearLinkCookie(res: Response): void {
  res.clearCookie(LINK_TOKEN_COOKIE, { ...linkCookieOptions(), maxAge: undefined });
}

/** The login page has the text for each code (`src/lib/sso-problems.ts`); it never shows text from the address. */
export type SsoOutcome = "cancelled" | "expired" | "conflict" | "failed";

const outcomeUrl = (appUrl: string, outcome: SsoOutcome) => `${appUrl}/?sso_error=${outcome}`;

export function ssoFailureRedirect(error: unknown, appUrl: string, issuerUrl: string): string {
  if (error instanceof SsoIdentityError && error.code === "EMAIL_UNVERIFIED") {
    const url = new URL("/email/verify", issuerUrl);
    url.searchParams.set("source", "cloud_sso");
    return url.toString();
  }
  return outcomeUrl(appUrl, "failed");
}

export function startSso(req: Request, res: Response): void {
  const config = getSsoConfig();
  if (!isSsoAuthMode() || !config.configured) {
    res.status(503).json({ error: "SSO is not configured" });
    return;
  }

  const state = base64Url(randomBytes(32));
  const verifier = base64Url(randomBytes(64));
  clearLinkCookie(res);
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  res.cookie(STATE_COOKIE, state, cookieOptions());
  res.cookie(VERIFIER_COOKIE, verifier, cookieOptions());

  const url = new URL(`${config.issuerUrl}/oauth/authorize`);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: "cloud:access",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  res.redirect(url.toString());
}

async function getRemoteIdentity(accessToken: string, issuerUrl: string, requestId: string): Promise<RemoteIdentity> {
  const response = await fetch(`${issuerUrl}/api/v1/sso/user`, {
    redirect: "manual",
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "X-Request-Id": requestId },
  });
  const body = await response.json().catch(() => ({})) as RemoteIdentityResponse;
  if (!response.ok) {
    throw new SsoIdentityError(
      body.error?.code || "IDENTITY_REQUEST_FAILED",
      body.error?.message || `Identity request failed with HTTP ${response.status}`,
    );
  }
  if (!body.user?.id || !body.user.email) throw new Error("identity request failed");
  return {
    ...body.user,
    id: body.user.id,
    email: body.user.email.trim().toLowerCase(),
    workspaces: parseSsoWorkspaces(body.workspaces),
  };
}

async function syntheticAccountHasData(db: any, userId: string): Promise<boolean> {
  const counts = await Promise.all([
    db.project.count({ where: { userId } }),
    db.diagram.count({ where: { userId } }),
    db.note.count({ where: { userId } }),
    db.drawing.count({ where: { userId } }),
    db.flowchart.count({ where: { userId } }),
    db.backup.count({ where: { userId } }),
    db.entityChange.count({ where: { userId } }),
    db.userAiConfig.count({ where: { userId } }),
    db.aiChatSession.count({ where: { userId } }),
    db.aiSystemPrompt.count({ where: { userId } }),
    db.userAiRule.count({ where: { userId } }),
    db.userPreference.count({ where: { userId } }),
    db.teamMember.count({ where: { userId } }),
    db.team.count({ where: { createdBy: userId } }),
    db.teamAuditEvent.count({ where: { actorId: userId } }),
    db.mcpOAuthAuthorization.count({ where: { userId } }),
    db.mcpOAuthToken.count({ where: { userId } }),
  ]);
  return counts.some((count) => count > 0);
}

/** The login page decides by these codes what it shows; the messages are for the log and other clients. */
type SsoLinkCode = "SSO_LINK_EXPIRED" | "SSO_LINK_PASSWORD" | "SSO_LINK_ACCOUNT_TAKEN" | "SSO_LINK_IDENTITY_TAKEN" | "SSO_LINK_FAILED";

class SsoLinkError extends Error {
  constructor(message: string, readonly code: SsoLinkCode, readonly status = 409) {
    super(message);
  }
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie("token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export async function finishSso(req: Request, res: Response): Promise<void> {
  const config = getSsoConfig();
  let phase = "validate_callback";
  const clear = () => {
    res.clearCookie(STATE_COOKIE, { ...cookieOptions(), maxAge: undefined });
    res.clearCookie(VERIFIER_COOKIE, { ...cookieOptions(), maxAge: undefined });
  };

  if (!isSsoAuthMode() || !config.configured) {
    res.status(503).json({ error: "SSO is not configured" });
    return;
  }

  const state = typeof req.query.state === "string" ? req.query.state : "";
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const expectedState = req.cookies[STATE_COOKIE] as string | undefined;
  const verifier = req.cookies[VERIFIER_COOKIE] as string | undefined;
  clear();
  // The user pressed "Cancel" on the SaaS consent screen; that is not an invalid response.
  if (req.query.error === "access_denied" && state && state === expectedState) {
    res.redirect(outcomeUrl(config.appUrl, "cancelled"));
    return;
  }
  // Any other error, such as a scope the account site does not know, does not go away with another try.
  if (req.query.error && req.query.error !== "access_denied") {
    logger.error({ phase, err: String(req.query.error).slice(0, 100) }, "Cloud SSO callback failed");
    res.redirect(outcomeUrl(config.appUrl, "failed"));
    return;
  }
  if (!code || !state || !expectedState || state !== expectedState || !verifier) {
    res.redirect(outcomeUrl(config.appUrl, "expired"));
    return;
  }

  try {
    phase = "exchange_token";
    const requestId = req.header("X-Request-Id") || randomUUID();
    const tokenResponse = await fetch(`${config.issuerUrl}/oauth/token`, {
      method: "POST",
      // The issuer answers directly; a redirect comes from a proxy such as Cloudflare Access or a wrong URL.
      redirect: "manual",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "X-Request-Id": requestId,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        code,
        code_verifier: verifier,
      }),
    });
    const token = await tokenResponse.json().catch(() => ({})) as { access_token?: string; error?: string };
    if (!tokenResponse.ok || !token.access_token) throw new Error(`token exchange failed with HTTP ${tokenResponse.status}`);

    phase = "fetch_identity";
    const remote = await getRemoteIdentity(token.access_token, config.issuerUrl, requestId);

    phase = "sync_user";
    const users = prisma as any;
    const [subjectUser, emailUser] = await Promise.all([
      users.user.findUnique({ where: { ssoSubject: remote.id } }),
      users.user.findUnique({ where: { email: remote.email } }),
    ]);
    const action = resolveSsoAccountAction(subjectUser, emailUser, remote);
    if (action === "conflict") {
      res.redirect(outcomeUrl(config.appUrl, "conflict"));
      return;
    }
    if (action === "link") {
      res.cookie(LINK_TOKEN_COOKIE, token.access_token, linkCookieOptions());
      res.redirect(`${config.appUrl}/?sso_link=required`);
      return;
    }

    let user = subjectUser;
    if (action === "create") {
      user = await users.user.create({
        data: {
          ssoSubject: remote.id,
          ssoEmail: remote.email,
          email: remote.email,
          name: remote.name || remote.email.split("@")[0],
          password: hashPassword(base64Url(randomBytes(48))),
          isSuperAdmin: false,
        },
      });
    } else {
      user = await users.user.update({
        where: { id: user.id },
        data: { email: remote.email, ssoEmail: remote.email, name: remote.name || user.name },
      });
    }

    phase = "sync_workspaces";
    await syncSsoWorkspaces(users, user.id, remote.workspaces);
    const session = await createSession(user.id, remote.email, user.name);
    setSessionCookie(res, session);
    res.redirect(config.appUrl);
  } catch (error) {
    logger.error({ phase, err: error instanceof Error ? error.message : "Unknown SSO error" }, "Cloud SSO callback failed");
    res.redirect(ssoFailureRedirect(error, config.appUrl, config.issuerUrl));
  }
}

export async function linkSsoAccount(req: Request, res: Response): Promise<void> {
  const config = getSsoConfig();
  const accessToken = req.cookies[LINK_TOKEN_COOKIE] as string | undefined;
  if (!isSsoAuthMode() || !config.configured || !accessToken) {
    res.status(401).json({ error: "The SSO linking request has expired. Start SSO login again.", code: "SSO_LINK_EXPIRED" satisfies SsoLinkCode });
    return;
  }

  try {
    const remote = await getRemoteIdentity(accessToken, config.issuerUrl, req.header("X-Request-Id") || randomUUID());
    const users = prisma as any;
    const user = await users.user.findUnique({ where: { email: remote.email } });
    if (!user || !verifyPassword(req.body.password, user.password || "")) {
      res.status(401).json({ error: "Unable to verify the existing Cloud account.", code: "SSO_LINK_PASSWORD" satisfies SsoLinkCode });
      return;
    }

    // Serializable, so the temporary account is never deleted together with data it got after the check.
    const linked = await retryOnConflict<any>(() => users.$transaction(async (db: any) => {
      const target = await db.user.findUnique({ where: { id: user.id } });
      const subjectOwner = await db.user.findUnique({ where: { ssoSubject: remote.id } });
      if (!target || !verifyPassword(req.body.password, target.password || "")) {
        throw new SsoLinkError("Unable to verify the existing Cloud account.", "SSO_LINK_PASSWORD", 401);
      }
      if (target.ssoSubject && target.ssoSubject !== remote.id) {
        throw new SsoLinkError("This Cloud account is already linked to another SSO identity.", "SSO_LINK_ACCOUNT_TAKEN");
      }
      if (subjectOwner && subjectOwner.id !== target.id) {
        const replaceable = subjectOwner.email === ssoStorageEmail(remote.id)
          && subjectOwner.ssoEmail?.toLowerCase() === remote.email
          && !subjectOwner.isSuperAdmin;
        if (!replaceable || await syntheticAccountHasData(db, subjectOwner.id)) {
          throw new SsoLinkError("Automatic linking stopped because the SSO identity already owns another Cloud account or data.", "SSO_LINK_IDENTITY_TAKEN");
        }
        await db.user.delete({ where: { id: subjectOwner.id } });
      }
      return db.user.update({
        where: { id: target.id },
        data: { ssoSubject: remote.id, ssoEmail: remote.email },
      });
    }, { isolationLevel: "Serializable" }));

    await syncSsoWorkspaces(users, linked.id, remote.workspaces);
    clearLinkCookie(res);
    const session = await createSession(linked.id, remote.email, linked.name);
    setSessionCookie(res, session);
    logger.info({ userId: linked.id, ssoSubject: remote.id }, "Linked existing Cloud account to SSO identity");
    res.json({
      success: true,
      user: {
        id: linked.id,
        email: remote.email,
        name: linked.name,
        isSuperAdmin: false,
        isSso: true,
        user_metadata: { name: linked.name },
      },
    });
  } catch (error) {
    if (error instanceof SsoLinkError) {
      res.status(error.status).json({ error: error.message, code: error.code });
      return;
    }
    logger.error({ err: error instanceof Error ? error.message : "Unknown SSO link error" }, "Cloud SSO account linking failed");
    res.status(401).json({ error: "The SSO linking request is invalid or expired.", code: "SSO_LINK_FAILED" satisfies SsoLinkCode });
  }
}

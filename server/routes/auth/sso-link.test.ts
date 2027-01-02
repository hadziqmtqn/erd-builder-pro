import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  findUnique: vi.fn(),
  hasData: { value: 0 },
}));
vi.mock("../../lib/prisma.js", () => {
  const count = async () => db.hasData.value;
  const tables = new Proxy({ user: { findUnique: db.findUnique } } as Record<string, unknown>, {
    get: (target, name: string) => target[name] ?? { count },
  });
  return { prisma: { user: { findUnique: db.findUnique }, $transaction: (run: (tx: unknown) => unknown) => run(tables) } };
});

import { hashPassword } from "../../lib/desktop-auth.js";
import { logger } from "../../lib/logger.js";
import { linkSsoAccount } from "./sso.js";

const REMOTE = { id: "sso-user", email: "owner@example.com" };
const owner = { id: "local-user", email: REMOTE.email, password: hashPassword("old-password"), ssoSubject: null as string | null };

/** The rows a lookup by email, by id and by SSO identity finds. */
function rows(account: object | null, subjectOwner: object | null = null) {
  db.findUnique.mockImplementation(async ({ where }: { where: Record<string, string> }) => (where.ssoSubject ? subjectOwner : account));
}

async function link(password: string, cookies: Record<string, string> = { erdbpro_sso_link_token: "access-1" }) {
  const answer = { status: 200, body: {} as Record<string, unknown> };
  const response = {
    status: (code: number) => { answer.status = code; return response; },
    json: (body: Record<string, unknown>) => { answer.body = body; },
  } as unknown as Response;
  await linkSsoAccount({ body: { password }, cookies, header: () => undefined } as unknown as Request, response);
  return [answer.status, answer.body.code];
}

beforeEach(() => {
  vi.stubEnv("AUTH_MODE", "sso");
  vi.stubEnv("DATABASE_URL", "postgresql://localhost/erd");
  vi.stubEnv("ERD_INSTALL_MODE", "web");
  vi.stubEnv("APP_URL", "https://cloud.example.com");
  vi.stubEnv("SSO_ISSUER_URL", "https://account.example.com");
  vi.stubEnv("SSO_CLIENT_ID", "cloud-client");
  vi.stubEnv("SSO_REDIRECT_URI", "https://cloud.example.com/api/sso/callback");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ user: REMOTE, workspaces: [] }), { status: 200 })));
  db.hasData.value = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// The login page decides by `code` what it shows (src/lib/sso-problems.ts).
describe("ERD-014.23 why an old Cloud account is not linked", () => {
  it("tells a link that ran out of time from a wrong password", async () => {
    rows(owner);
    expect(await link("old-password", {})).toEqual([401, "SSO_LINK_EXPIRED"]);
    expect(await link("wrong-password")).toEqual([401, "SSO_LINK_PASSWORD"]);
  });

  it("gives the other reasons only to someone who knows the password", async () => {
    rows({ ...owner, ssoSubject: "someone-else" });
    expect(await link("wrong-password")).toEqual([401, "SSO_LINK_PASSWORD"]);
    expect(await link("old-password")).toEqual([409, "SSO_LINK_ACCOUNT_TAKEN"]);

    rows(owner, { id: "other-user", email: "other@example.com", ssoEmail: REMOTE.email });
    expect(await link("wrong-password")).toEqual([401, "SSO_LINK_PASSWORD"]);
    expect(await link("old-password")).toEqual([409, "SSO_LINK_IDENTITY_TAKEN"]);
  });

  it("gives the same answer when no account has this email", async () => {
    rows(null);
    expect(await link("old-password")).toEqual([401, "SSO_LINK_PASSWORD"]);
  });

  it("says that the link failed when the account site refuses the request", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    rows(owner);
    expect(await link("old-password")).toEqual([401, "SSO_LINK_FAILED"]);
  });
});

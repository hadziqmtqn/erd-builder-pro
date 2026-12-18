import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAuthorization: vi.fn(),
  decideAuthorization: vi.fn(),
}));

vi.mock("../lib/middleware.js", () => ({ authenticate: vi.fn() }));
vi.mock("../lib/logger.js", () => ({ logger: { warn: vi.fn() } }));
vi.mock("../lib/config.js", () => ({
  SUPABASE_ANON_KEY: "",
  SUPABASE_SERVICE_ROLE_KEY: "",
  SUPABASE_URL: "",
  useLocalAuth: () => true,
}));
vi.mock("../mcp/local-oauth.js", () => ({
  getLocalMcpOAuthProvider: () => ({
    getAuthorization: mocks.getAuthorization,
    decideAuthorization: mocks.decideAuthorization,
  }),
}));

import { proxyConsent } from "./oauth-consent.js";

const appHost = "erd.example.com";

/** A request the `authenticate` middleware has already accepted, by default on the session cookie only. */
function request(headers: Record<string, string> = {}) {
  return {
    params: { authorizationId: "auth-1" },
    headers: { host: appHost, ...headers },
    protocol: "https",
    cookies: { token: "session-token" },
    user: { id: "user-1", email: "staff@example.com" },
  } as any;
}

function response() {
  return { json: vi.fn().mockReturnThis(), status: vi.fn().mockReturnThis(), set: vi.fn().mockReturnThis() } as any;
}

beforeEach(() => {
  mocks.getAuthorization.mockReset().mockResolvedValue({ authorization_id: "auth-1", scope: "mcp:read" });
  mocks.decideAuthorization.mockReset().mockResolvedValue("http://127.0.0.1:5555/callback?code=abc");
});

describe("MCP OAuth consent on the session cookie (BUG-103)", () => {
  it("shows the consent details to a signed-in user without a stored Bearer token", async () => {
    const res = response();

    await proxyConsent(request(), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      authorization_id: "auth-1",
      scope: "mcp:read",
      user: { id: "user-1", email: "staff@example.com" },
    });
  });

  it("accepts a cookie-only decision from the app's own origin", async () => {
    const res = response();

    await proxyConsent(request({ origin: `https://${appHost}` }), res, "approve");

    expect(mocks.decideAuthorization).toHaveBeenCalledWith("auth-1", "user-1", "approve");
    expect(res.json).toHaveBeenCalledWith({ redirect_url: "http://127.0.0.1:5555/callback?code=abc" });
  });

  it.each([
    ["another origin on the same site", { origin: "https://evil.example.com" }],
    ["no Origin header", {}],
  ])("refuses a cookie-only decision from %s", async (_label, headers) => {
    const res = response();

    await proxyConsent(request(headers), res, "approve");

    expect(res.status).toHaveBeenCalledWith(403);
    expect(mocks.decideAuthorization).not.toHaveBeenCalled();
  });

  it("keeps accepting a Bearer decision, which a cross-site page cannot send", async () => {
    const res = response();

    await proxyConsent(request({ authorization: "Bearer session-token" }), res, "deny");

    expect(mocks.decideAuthorization).toHaveBeenCalledWith("auth-1", "user-1", "deny");
  });

  it("still answers 401 when no user was authenticated", async () => {
    const req = request({ origin: `https://${appHost}` });
    delete req.user;
    const res = response();

    await proxyConsent(req, res, "approve");

    expect(res.status).toHaveBeenCalledWith(401);
    expect(mocks.decideAuthorization).not.toHaveBeenCalled();
  });
});

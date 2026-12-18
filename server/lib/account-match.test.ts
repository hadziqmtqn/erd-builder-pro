import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import cookieParser from "cookie-parser";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isSsoAuthMode: vi.fn(() => true),
  sessionFindFirst: vi.fn(),
  sessionUpdateMany: vi.fn(),
}));

vi.mock("./config.js", () => ({ isSsoAuthMode: mocks.isSsoAuthMode }));
vi.mock("./prisma.js", () => ({ prisma: { session: { findFirst: mocks.sessionFindFirst, updateMany: mocks.sessionUpdateMany } } }));

const { accountMatchFor, accountMatchGuard, accountMatchStatus, continueAsCloudAccount } = await import("./account-match.js");

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const CLOUD_SUBJECT = "01a0c6f4-1111-7000-8000-000000000001";
const OTHER_SUBJECT = "01a0c6f4-2222-7000-8000-000000000002";
const NONCE = "AAECAwQFBgcICQoLDA0ODw";

function hintFor(subject: string, nonce = NONCE, key = KEY): string {
  return `v1.${nonce}.${createHmac("sha256", key).update(`v1|${nonce}|${subject}`).digest("base64url")}`;
}

function setEnv(values: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

beforeEach(() => {
  setEnv({ ACCOUNT_HINT_KEY: KEY, ACCOUNT_HINT_COOKIE_DOMAIN: ".erdbuilderpro.com", ACCOUNT_HINT_COOKIE_NAME: undefined });
  mocks.isSsoAuthMode.mockReturnValue(true);
  mocks.sessionFindFirst.mockResolvedValue({ accountHintAck: null, user: { ssoSubject: CLOUD_SUBJECT } });
  mocks.sessionUpdateMany.mockResolvedValue({ count: 1 });
});

afterEach(() => {
  setEnv({ ACCOUNT_HINT_KEY: undefined, ACCOUNT_HINT_COOKIE_DOMAIN: undefined, ACCOUNT_HINT_COOKIE_NAME: undefined });
  vi.clearAllMocks();
});

describe("accountMatchStatus", () => {
  it("matches a MAC computed by SaaS for the Cloud session's SSO subject", () => {
    expect(accountMatchStatus(hintFor(CLOUD_SUBJECT), CLOUD_SUBJECT)).toBe("match");
  });

  it("is a mismatch for a valid cookie of another SaaS account, or one signed with another environment's key", () => {
    expect(accountMatchStatus(hintFor(OTHER_SUBJECT), CLOUD_SUBJECT)).toBe("mismatch");
    expect(accountMatchStatus(hintFor(CLOUD_SUBJECT, NONCE, "staging-key"), CLOUD_SUBJECT)).toBe("mismatch");
  });

  it("treats the cookie the user chose to continue with as a match, but not a newer one", () => {
    const other = hintFor(OTHER_SUBJECT);
    expect(accountMatchStatus(other, CLOUD_SUBJECT, other)).toBe("match");
    expect(accountMatchStatus(hintFor(OTHER_SUBJECT, "BBECAwQFBgcICQoLDA0ODw"), CLOUD_SUBJECT, other)).toBe("mismatch");
  });

  it.each([
    ["no cookie", undefined, CLOUD_SUBJECT],
    ["malformed cookie", "v1.short.mac", CLOUD_SUBJECT],
    ["other version", hintFor(OTHER_SUBJECT).replace(/^v1/, "v2"), CLOUD_SUBJECT],
    ["no SSO subject", hintFor(OTHER_SUBJECT), null],
  ])("is unknown with %s", (_label, hint, subject) => {
    expect(accountMatchStatus(hint, subject)).toBe("unknown");
  });

  it("is unknown when the key or domain is empty, or outside SSO mode", () => {
    setEnv({ ACCOUNT_HINT_KEY: "" });
    expect(accountMatchStatus(hintFor(OTHER_SUBJECT), CLOUD_SUBJECT)).toBe("unknown");
    setEnv({ ACCOUNT_HINT_KEY: KEY, ACCOUNT_HINT_COOKIE_DOMAIN: "" });
    expect(accountMatchStatus(hintFor(OTHER_SUBJECT), CLOUD_SUBJECT)).toBe("unknown");
    setEnv({ ACCOUNT_HINT_COOKIE_DOMAIN: ".erdbuilderpro.com" });
    mocks.isSsoAuthMode.mockReturnValue(false);
    expect(accountMatchStatus(hintFor(OTHER_SUBJECT), CLOUD_SUBJECT)).toBe("unknown");
  });
});

describe("account match over HTTP", () => {
  let baseUrl = "";
  let close: () => void;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use("/api", accountMatchGuard);
    app.get("/api/me", async (req, res) => { res.json({ account_match: await accountMatchFor(req) }); });
    app.post("/api/account-match/continue", continueAsCloudAccount);
    app.all(/^\/api\/.*/, (_req, res) => { res.json({ ok: true }); });
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });

  afterAll(() => close());

  function call(method: string, path: string, cookies: Record<string, string>) {
    const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
    return fetch(baseUrl + path, { method, headers: { cookie, "content-type": "application/json" }, body: method === "GET" ? undefined : "{}" });
  }

  it("rejects document writes with 409 ACCOUNT_MISMATCH and keeps reads working", async () => {
    const cookies = { token: "cloud-session", erdbpro_account_hint: hintFor(OTHER_SUBJECT) };
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await call(method, "/api/notes/abc", cookies);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "This browser is signed in to a different ERDBPro account.", code: "ACCOUNT_MISMATCH" });
    }
    expect((await call("GET", "/api/notes/abc", cookies)).status).toBe(200);
    expect(await (await call("GET", "/api/me", cookies)).json()).toEqual({ account_match: "mismatch" });
  });

  it.each(["/api/logout", "/api/sso/login", "/api/control-plane/events", "/api/log/update"])("lets %s through while mismatched", async (path) => {
    const res = await call("POST", path, { token: "cloud-session", erdbpro_account_hint: hintFor(OTHER_SUBJECT) });
    expect(res.status).toBe(200);
  });

  it("lets writes through on match, without a cookie, and never looks up the session without a cookie", async () => {
    expect((await call("POST", "/api/notes", { token: "cloud-session", erdbpro_account_hint: hintFor(CLOUD_SUBJECT) })).status).toBe(200);
    mocks.sessionFindFirst.mockClear();
    expect((await call("POST", "/api/notes", { token: "cloud-session" })).status).toBe(200);
    expect(mocks.sessionFindFirst).not.toHaveBeenCalled();
  });

  it("reads only the cookie named for this environment", async () => {
    setEnv({ ACCOUNT_HINT_COOKIE_NAME: "erdbpro_account_hint_staging" });
    const production = { token: "cloud-session", erdbpro_account_hint: hintFor(OTHER_SUBJECT) };
    expect((await call("POST", "/api/notes", production)).status).toBe(200);
    const staging = { token: "cloud-session", erdbpro_account_hint_staging: hintFor(OTHER_SUBJECT) };
    expect((await call("POST", "/api/notes", staging)).status).toBe(409);
  });

  it("falls back to unknown when the session lookup fails", async () => {
    mocks.sessionFindFirst.mockRejectedValueOnce(new Error("db down"));
    expect((await call("POST", "/api/notes", { token: "cloud-session", erdbpro_account_hint: hintFor(OTHER_SUBJECT) })).status).toBe(200);
  });

  it("Continue stores the current cookie value server-side on the Cloud session and answers match", async () => {
    const hint = hintFor(OTHER_SUBJECT);
    const res = await call("POST", "/api/account-match/continue", { token: "cloud-session", erdbpro_account_hint: hint });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ account_match: "match" });
    expect(mocks.sessionUpdateMany).toHaveBeenCalledWith({ where: { token: "cloud-session" }, data: { accountHintAck: hint } });

    mocks.sessionFindFirst.mockResolvedValue({ accountHintAck: hint, user: { ssoSubject: CLOUD_SUBJECT } });
    expect((await call("POST", "/api/notes", { token: "cloud-session", erdbpro_account_hint: hint })).status).toBe(200);
  });

  it("Continue stores nothing when there is no mismatch, and needs a Cloud session", async () => {
    const res = await call("POST", "/api/account-match/continue", { token: "cloud-session", erdbpro_account_hint: hintFor(CLOUD_SUBJECT) });
    expect(await res.json()).toEqual({ account_match: "match" });
    expect(mocks.sessionUpdateMany).not.toHaveBeenCalled();
    expect((await call("POST", "/api/account-match/continue", {})).status).toBe(401);
    mocks.sessionFindFirst.mockResolvedValueOnce(null);
    expect((await call("POST", "/api/account-match/continue", { token: "stale" })).status).toBe(401);
  });

  it("never echoes the cookie value, a MAC or a SaaS subject in responses", async () => {
    const hint = hintFor(OTHER_SUBJECT);
    const bodies = await Promise.all([
      call("POST", "/api/notes", { token: "cloud-session", erdbpro_account_hint: hint }).then((r) => r.text()),
      call("GET", "/api/me", { token: "cloud-session", erdbpro_account_hint: hint }).then((r) => r.text()),
    ]);
    for (const body of bodies) {
      expect(body).not.toContain(hint.split(".")[2]);
      expect(body).not.toContain(OTHER_SUBJECT);
    }
  });
});

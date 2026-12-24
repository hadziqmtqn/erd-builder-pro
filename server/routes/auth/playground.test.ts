import cookieParser from "cookie-parser";
import express from "express";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// ERD-012.1: the public demo has no login. The real config, auth router and Prisma module run here with no database
// configured, which is how the demo runs on Vercel.
vi.hoisted(() => {
  for (const key of ["AUTH_MODE", "DATABASE_URL", "ERD_INSTALL_MODE", "SUPABASE_URL", "VITE_SUPABASE_URL"]) vi.stubEnv(key, "");
  vi.stubEnv("PLAYGROUND_MODE", "true");
  vi.stubEnv("GUEST_AI_ENABLED", "true");
  vi.stubEnv("VERCEL", "1");
});

const { default: authRouter } = await import("./index.js");
const { default: aiRouter } = await import("../ai/index.js");
const { prisma } = await import("../../lib/prisma.js");
const { default: aiProxy } = await import("../../../api/ai-proxy.js");

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api", authRouter);
  app.use("/api/ai", aiRouter);
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind a TCP port");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.unstubAllEnvs();
});

const post = (path: string, body: unknown) => fetch(`${baseUrl}${path}`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

describe("Playground (ERD-012.1)", () => {
  it("opens no database", () => {
    expect(prisma).toBeNull();
  });

  it("tells the page with its first request that visitors are guests", async () => {
    // A cookie left over from the time the demo had accounts changes nothing.
    const response = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: "token=old-session" } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ authenticated: false, playgroundMode: true });
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("advertises the mode without setup, passwords or AI", async () => {
    const config = await (await fetch(`${baseUrl}/api/auth-config`)).json();
    expect(config).toMatchObject({
      playgroundMode: true,
      installMode: "vercel",
      isDesktop: false,
      needsSetup: false,
      supportsPasswordUpdate: false,
      guestAiEnabled: false,
    });
    expect(config).not.toHaveProperty("desktopDefaultPassword");
  });

  it("creates no account and signs nobody in", async () => {
    const setup = await post("/api/setup", { name: "A", email: "a@example.com", password: "password-1", confirmPassword: "password-1" });
    const login = await post("/api/login", { email: "admin@local.dev", password: "admin123" });
    expect(setup.ok).toBe(false);
    expect(login.ok).toBe(false);
    expect(setup.headers.get("set-cookie")).toBeNull();
    expect(login.headers.get("set-cookie")).toBeNull();
  });

  it("refuses AI Chat although guest AI is enabled and the visitor brings a key", async () => {
    const response = await post("/api/ai/proxy", { messages: [{ role: "user", content: "hi" }], apiKey: "key", model: "model" });
    expect(response.status).toBe(403);
  });

  it("refuses the Vercel AI function, also for a request that claims a user and brings its own key", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const res = { statusCode: 0, body: null as unknown, status(code: number) { this.statusCode = code; return this; }, json(body: unknown) { this.body = body; return this; } };
    await aiProxy({ method: "POST", body: { messages: [], userId: "someone", apiKey: "key", baseUrl: "https://example.com" } }, res);
    expect(res.statusCode).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

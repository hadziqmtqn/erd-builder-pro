import fs from "node:fs";
import http, { createServer, type Server } from "node:http";
import type { Express } from "express";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// BUG-218: the real server/index.ts runs here in each install mode, on an in-memory user and session store.
const db = vi.hoisted(() => {
  const users: Record<string, any>[] = [];
  const sessions: Record<string, any>[] = [];
  const nothing = { findMany: async () => [], findFirst: async () => null, findUnique: async () => null, count: async () => 0 };
  const prisma = new Proxy({
    user: {
      ...nothing,
      findFirst: async () => users[0] ?? null,
      findUnique: async () => users[0] ?? null,
      create: async ({ data }: any) => { users.push({ id: "user-1", ...data }); return users[0]; },
    },
    session: {
      ...nothing,
      create: async ({ data }: any) => { sessions.push(data); return data; },
      findFirst: async ({ where }: any) => sessions.find(row => row.token === where.token) ?? null,
      deleteMany: async () => ({ count: 0 }),
    },
  } as Record<string, unknown>, { get: (target, name: string) => target[name] ?? (name.startsWith("$") ? async () => [] : nothing) });
  return { users, sessions, prisma };
});
vi.mock("./prisma.js", () => ({ prisma: db.prisma }));

const SQLITE_URL = "file:/data/erd-builder.db";
const MODES = {
  Desktop: { ERD_INSTALL_MODE: "desktop", DATABASE_URL: SQLITE_URL },
  CLI: { ERD_INSTALL_MODE: "cli", DATABASE_URL: SQLITE_URL },
  "Docker on SQLite": { ERD_INSTALL_MODE: "docker", DATABASE_URL: SQLITE_URL },
  "Self-host": { DATABASE_URL: "postgresql://user:pass@db:5432/erdbpro" },
  Cloud: { DATABASE_URL: "postgresql://user:pass@db:5432/erdbpro", AUTH_MODE: "sso" },
  Playground: { PLAYGROUND_MODE: "true" },
};
type Mode = keyof typeof MODES;
type Headers = Record<string, string>;

let server: Server;
let port: number;

async function start(mode: Mode, env: Record<string, string> = {}) {
  // Clear what a developer shell or .env could set, so only this case decides the install mode.
  for (const key of ["AUTH_MODE", "CORS_ORIGINS", "DATABASE_URL", "DOCKER", "ERD_INSTALL_MODE", "MCP_PUBLIC_URL", "PLAYGROUND_MODE", "SUPABASE_URL", "VERCEL", "VITE_SUPABASE_URL"]) vi.stubEnv(key, "");
  for (const [key, value] of Object.entries({ NODE_ENV: "production", ...MODES[mode], ...env })) vi.stubEnv(key, value);
  vi.resetModules();
  const { default: app } = await import("../index.js") as { default: Express };
  (await import("./db-state.js")).setDbReady();
  // Stands in for the page that server/run.ts serves in the CLI.
  app.get("/", (_req, res) => { res.send("page"); });
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
}

async function stop() {
  await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  vi.unstubAllEnvs();
}

/** `fetch` does not let a test choose Host and Origin. */
function call(path: string, headers: Headers = {}, method = "GET", body?: string) {
  return new Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, path, method, headers: { Host: `localhost:${port}`, ...headers } }, response => {
      let text = "";
      response.on("data", chunk => { text += chunk; });
      response.on("end", () => resolve({ status: response.statusCode!, body: text, headers: response.headers }));
    });
    request.on("upgrade", () => reject(new Error("The server accepted a WebSocket")));
    request.on("error", reject);
    request.end(body);
  });
}

const signsIn = async (headers: Headers = {}) => {
  const response = await call("/api/me", headers);
  return response.status === 200 && Boolean(JSON.parse(response.body).token);
};

beforeEach(() => { db.users.length = 0; db.sessions.length = 0; });

describe.each(["Desktop", "CLI"] as const)("BUG-218 %s", mode => {
  beforeAll(() => start(mode), 60_000);
  afterAll(stop);

  const own = (host: string) => ({ Host: `${host}:${port}`, Origin: `http://${host}:${port}` });

  it("signs in the app's own page on this computer", async () => {
    for (const host of ["localhost", "127.0.0.1"]) {
      expect(await signsIn({ Host: `${host}:${port}`, "Sec-Fetch-Site": "same-origin" })).toBe(true);
      expect(await signsIn(own(host))).toBe(true);
    }
    // The same server under its other name, and a port that an SSH tunnel chose.
    expect(await signsIn({ Host: `127.0.0.1:${port}`, Origin: `http://localhost:${port}` })).toBe(true);
    expect(await signsIn({ Host: "localhost:8080", Origin: "http://localhost:8080" })).toBe(true);
  });

  it("signs in the Desktop window and lets it read the answer", async () => {
    for (const origin of ["tauri://localhost", "http://tauri.localhost"]) {
      const response = await call("/api/me", { Origin: origin, "Sec-Fetch-Site": "cross-site" });
      expect(JSON.parse(response.body).token).toBeTruthy();
      expect(response.headers["access-control-allow-origin"]).toBe(origin);
      const preflight = await call("/api/projects", { Origin: origin, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "authorization" }, "OPTIONS");
      expect(preflight.status).toBe(204);
      expect(preflight.headers["access-control-allow-origin"]).toBe(origin);
    }
  });

  it("answers a program on this computer, which sends no Origin", async () => {
    expect((await call("/api/health")).status).toBe(200);
    expect(await signsIn()).toBe(true);
  });

  it.each([
    "https://other.example",
    "http://other.example",
    "null",
    "file://",
    "https://localhost.other.example",
    "https://my-app.vercel.app",
    "http://localhost:1",
    "https://tauri.localhost",
    "http://tauri.localhost:8080",
    "tauri://other",
    "chrome-extension://abcdefghijklmnop",
  ])("refuses %s before anything is stored", async origin => {
    for (const [path, method] of [["/api/me", "GET"], ["/api/me", "OPTIONS"], ["/api/login", "POST"], ["/api/logout", "POST"], ["/", "GET"]]) {
      const response = await call(path, { Origin: origin, "Content-Type": "text/plain" }, method, method === "POST" ? "{}" : undefined);
      expect(response.status, `${method} ${path}`).toBe(403);
      expect(response.headers["access-control-allow-origin"]).toBeUndefined();
      expect(response.headers["set-cookie"]).toBeUndefined();
    }
    expect(db.users).toHaveLength(0);
    expect(db.sessions).toHaveLength(0);
  });

  it("refuses a name that is not this computer's, also without an Origin", async () => {
    for (const host of ["other.example", `other.example:${port}`, `localhost.other.example:${port}`, "192.168.1.20:3101", "tauri.localhost"]) {
      expect((await call("/api/me", { Host: host })).status, host).toBe(403);
      expect((await call("/api/me", { Host: host, Origin: `http://${host}`, "Sec-Fetch-Site": "same-origin" })).status, host).toBe(403);
      expect((await call("/", { Host: host })).status, host).toBe(403);
    }
    expect(db.sessions).toHaveLength(0);
  });

  it("refuses a request that another page makes without an Origin, such as an image", async () => {
    for (const site of ["cross-site", "same-site"]) {
      for (const path of ["/api/me", "/API/me", "/api/me?x=/api/serve/a"]) {
        expect((await call(path, { "Sec-Fetch-Site": site, "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" })).status, path).toBe(403);
        expect((await call(path, { "Sec-Fetch-Site": site, "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" })).status, path).toBe(403);
      }
    }
    expect(db.sessions).toHaveLength(0);
  });

  it("opens the app from a link on another page and shows stored images in the Desktop window", async () => {
    expect((await call("/", { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" })).body).toBe("page");
    // An <img> sends no Origin. Without a session the route itself answers.
    expect((await call("/api/serve/a.png", { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" })).status).toBe(401);
  });

  it("refuses a WebSocket from another page", async () => {
    const upgrade = { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" };
    expect((await call("/api/me", { ...upgrade, Origin: "https://other.example" })).status).toBe(403);
    expect(db.sessions).toHaveLength(0);
  });
});

describe("BUG-218 settings", () => {
  afterEach(stop);

  it("accepts the addresses in CORS_ORIGINS", async () => {
    await start("CLI", { CORS_ORIGINS: "https://erd.example.com, http://192.168.1.20:3101" });
    expect(await signsIn({ Host: "erd.example.com", Origin: "https://erd.example.com" })).toBe(true);
    expect(await signsIn({ Origin: "https://erd.example.com" })).toBe(true);
    expect(await signsIn({ Host: "192.168.1.20:3101" })).toBe(true);
    expect((await call("/api/me", { Origin: "https://other.example" })).status).toBe(403);
    expect((await call("/api/me", { Host: "other.example" })).status).toBe(403);
  }, 60_000);

  it("accepts the Vite page on another local port in development only", async () => {
    await start("Desktop", { NODE_ENV: "development" });
    expect(await signsIn({ Origin: "http://localhost:3098" })).toBe(true);
    expect((await call("/api/me", { Origin: "https://other.example" })).status).toBe(403);
  }, 60_000);
});

it("BUG-218 keeps the Desktop window on the address that the server accepts", () => {
  // With useHttpsScheme: true, Windows would use https://tauri.localhost.
  const { app } = JSON.parse(fs.readFileSync("src-tauri/tauri.conf.json", "utf8"));
  expect(app.windows.map((window: { useHttpsScheme?: boolean }) => Boolean(window.useHttpsScheme))).toEqual([false]);
});

describe.each(["Docker on SQLite", "Self-host", "Cloud", "Playground"] as const)("BUG-218 leaves %s as it was", mode => {
  beforeAll(() => start(mode), 60_000);
  afterAll(stop);

  it("answers on any host name and signs nobody in", async () => {
    const response = await call("/api/me", { Host: "erd.example.com", Origin: "https://erd.example.com", "Sec-Fetch-Site": "cross-site" });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body).authenticated).toBe(false);
    expect((await call("/api/me", { Host: "erd.example.com", "Sec-Fetch-Site": "cross-site" })).status).toBe(200);
    expect((await call("/api/me", { Host: "erd.example.com", Origin: "https://my-app.vercel.app" })).headers["access-control-allow-origin"]).toBe("https://my-app.vercel.app");
    expect((await call("/api/me", { Host: "erd.example.com", Origin: "https://other.example" })).status).toBe(403);
    expect(db.sessions).toHaveLength(0);
  });
});

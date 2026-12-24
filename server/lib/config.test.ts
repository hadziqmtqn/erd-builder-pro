import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const environment = ["AUTH_MODE", "DATABASE_URL", "DOCKER", "ERD_INSTALL_MODE", "PLAYGROUND_MODE", "SUPABASE_URL", "VERCEL", "VITE_SUPABASE_URL"] as const;
const original = Object.fromEntries(environment.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of environment) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
  vi.restoreAllMocks();
  vi.resetModules();
});

async function installMode(env: { DATABASE_URL: string; ERD_INSTALL_MODE?: string }, dockerenv = false) {
  for (const key of ["DOCKER", "ERD_INSTALL_MODE", "VERCEL"]) delete process.env[key];
  Object.assign(process.env, env);
  const existsSync = fs.existsSync;
  vi.spyOn(fs, "existsSync").mockImplementation((path) => (path === "/.dockerenv" ? dockerenv : existsSync(path)));
  vi.resetModules();
  const config = await import("./config.js");
  return { mode: config.getInstallMode(), desktopInstall: config.isDesktopInstall() };
}

describe("Install mode (BUG-104)", () => {
  const sqlite = "file:/app/data/erd-builder.db";
  const postgres = "postgresql://localhost/erd";

  it("takes the mode the Docker image declares, also where /.dockerenv is missing (Kiri, Podman, Kubernetes)", async () => {
    await expect(installMode({ DATABASE_URL: sqlite, ERD_INSTALL_MODE: "docker" })).resolves.toEqual({ mode: "docker", desktopInstall: false });
    await expect(installMode({ DATABASE_URL: postgres, ERD_INSTALL_MODE: "docker" })).resolves.toEqual({ mode: "docker", desktopInstall: false });
  });

  it("still detects Docker Engine from /.dockerenv", async () => {
    await expect(installMode({ DATABASE_URL: sqlite }, true)).resolves.toEqual({ mode: "docker", desktopInstall: false });
  });

  it("treats only the Desktop and CLI apps on SQLite as single-user installs", async () => {
    await expect(installMode({ DATABASE_URL: sqlite, ERD_INSTALL_MODE: "desktop" })).resolves.toEqual({ mode: "desktop", desktopInstall: true });
    await expect(installMode({ DATABASE_URL: sqlite, ERD_INSTALL_MODE: "cli" })).resolves.toEqual({ mode: "cli", desktopInstall: true });
    await expect(installMode({ DATABASE_URL: postgres, ERD_INSTALL_MODE: "cli" })).resolves.toEqual({ mode: "cli", desktopInstall: false });
    await expect(installMode({ DATABASE_URL: postgres })).resolves.toEqual({ mode: "web", desktopInstall: false });
  });
});

async function ssoMode(input: { databaseUrl: string; installMode?: string }) {
  process.env.AUTH_MODE = "sso";
  process.env.DATABASE_URL = input.databaseUrl;
  process.env.ERD_INSTALL_MODE = input.installMode || "";
  process.env.SUPABASE_URL = "";
  vi.resetModules();
  return (await import("./config.js")).isSsoAuthMode();
}

describe("SSO runtime mode", () => {
  it("keeps Desktop and CLI local even when a shared .env enables SSO", async () => {
    await expect(ssoMode({ databaseUrl: "file:./data.db", installMode: "desktop" })).resolves.toBe(false);
    await expect(ssoMode({ databaseUrl: "postgresql://localhost/erd", installMode: "cli" })).resolves.toBe(false);
  });

  it("enables SSO only for the Cloud PostgreSQL runtime", async () => {
    await expect(ssoMode({ databaseUrl: "postgresql://localhost/erd" })).resolves.toBe(true);
  });
});

async function playground(env: Partial<Record<(typeof environment)[number], string>>) {
  // An empty value is what a developer .env cannot override, so only this case decides.
  for (const key of environment) process.env[key] = "";
  Object.assign(process.env, env);
  const existsSync = fs.existsSync;
  vi.spyOn(fs, "existsSync").mockImplementation((path) => path !== "/.dockerenv" && existsSync(path));
  vi.resetModules();
  const { logger } = await import("./logger.js");
  const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  const config = await import("./config.js");
  return { on: config.isPlaygroundMode(), config, warnings: warn.mock.calls.map(([, message]) => String(message)) };
}

describe("Playground mode (ERD-012.1)", () => {
  it("is off unless PLAYGROUND_MODE is true", async () => {
    await expect(playground({})).resolves.toMatchObject({ on: false, warnings: [] });
    await expect(playground({ PLAYGROUND_MODE: "false" })).resolves.toMatchObject({ on: false, warnings: [] });
  });

  it("runs without a database and is never taken for the Desktop app", async () => {
    const vercel = await playground({ PLAYGROUND_MODE: "true", VERCEL: "1" });
    expect(vercel).toMatchObject({ on: true, warnings: [] });
    expect(vercel.config.getInstallMode()).toBe("vercel");

    const node = await playground({ PLAYGROUND_MODE: " TRUE " });
    expect(node).toMatchObject({ on: true, warnings: [] });
    expect(node.config.getInstallMode()).toBe("web");
    expect(node.config.isDesktopInstall()).toBe(false);
  });

  it.each([
    ["official Cloud", { AUTH_MODE: "sso", DATABASE_URL: "postgresql://localhost/erd" }, "AUTH_MODE=sso"],
    ["Cloud settings without a database", { AUTH_MODE: " SSO " }, "AUTH_MODE=sso"],
    ["Self-host on PostgreSQL", { DATABASE_URL: "postgresql://owner:secret@db/erd" }, "DATABASE_URL"],
    ["Self-host on SQLite", { DATABASE_URL: "file:/app/data/erd-builder.db", ERD_INSTALL_MODE: "docker" }, "DATABASE_URL"],
    ["Supabase", { SUPABASE_URL: "https://example.supabase.co" }, "SUPABASE_URL"],
    ["Supabase through the public variable", { VITE_SUPABASE_URL: "https://example.supabase.co" }, "SUPABASE_URL"],
    ["Desktop", { ERD_INSTALL_MODE: "desktop" }, "Desktop"],
    ["CLI", { ERD_INSTALL_MODE: "cli" }, "CLI"],
  ])("ignores the flag on %s and says why once, without the value", async (_name, env, reason) => {
    const result = await playground({ PLAYGROUND_MODE: "true", ...env });
    expect(result.on).toBe(false);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("PLAYGROUND_MODE is ignored");
    expect(result.warnings[0]).toContain(reason);
    expect(result.warnings[0]).not.toMatch(/secret|example\.supabase\.co/);
  });
});

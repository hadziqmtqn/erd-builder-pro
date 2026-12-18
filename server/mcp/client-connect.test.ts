import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  connectClient,
  disconnectClient,
  ensureLauncherShim,
  findExecutable,
  getClientStates,
  readTomlServer,
  removeTomlServer,
  shimPath,
  testLaunch,
  upsertTomlServer,
  type ConnectEnv,
} from "./client-connect.js";

const isWindows = process.platform === "win32";
let home: string;
let bin: string;

async function fakeExecutable(name: string) {
  const file = path.join(bin, name);
  await fs.writeFile(file, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  return file;
}

function ctx(run: ConnectEnv["run"] = vi.fn(async () => ({ stdout: "", stderr: "" }))): ConnectEnv {
  return { home, platform: "darwin", env: {}, searchPath: async () => bin, run };
}

beforeEach(async () => {
  vi.stubEnv("ERD_INSTALL_MODE", "cli");
  home = await fs.mkdtemp(path.join(os.tmpdir(), "erdbpro-connect-"));
  bin = path.join(home, "bin");
  await fs.mkdir(bin);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(home, { recursive: true, force: true });
});

describe("Codex config.toml editing", () => {
  const launch = { command: "/Users/a b/.erdbpro/bin/erdbpro-cli-mcp", args: [] };

  it("appends the server table and keeps everything else", () => {
    const before = 'model = "gpt-5"\n\n[mcp_servers.other]\ncommand = "npx"\nargs = ["-y", "x"]\n';
    const after = upsertTomlServer(before, "erdbpro", launch);
    expect(after).toContain('[mcp_servers.other]\ncommand = "npx"');
    expect(after.endsWith('[mcp_servers.erdbpro]\ncommand = "/Users/a b/.erdbpro/bin/erdbpro-cli-mcp"\nargs = []\n')).toBe(true);
    expect(readTomlServer(after, "erdbpro")).toEqual({ kind: "table", command: launch.command, args: [] });
    expect(readTomlServer(after, "other")).toEqual({ kind: "table", command: "npx", args: ["-y", "x"] });
  });

  it("replaces an old entry and its subtables instead of adding a second one", () => {
    const before = '[mcp_servers.erdbpro]\ncommand = "/old/path"\nargs = [\n  "--x",\n]\n\n[mcp_servers.erdbpro.env]\nA = "1"\n\n[profiles.fast]\nmodel = "o4"\n';
    const after = upsertTomlServer(before, "erdbpro", launch);
    expect(after.match(/\[mcp_servers\.erdbpro\]/g)).toHaveLength(1);
    expect(after).not.toContain("/old/path");
    expect(after).not.toContain("[mcp_servers.erdbpro.env]");
    expect(after).toContain('[profiles.fast]\nmodel = "o4"');
  });

  it("reads quoted keys, literal strings, and multi-line args", () => {
    const text = "[mcp_servers.\"erdbpro\"]\ncommand = 'C:\\Program Files\\erdbpro-mcp.exe'\nargs = [\n  \"a\",\n  'b',\n]\n";
    expect(readTomlServer(text, "erdbpro")).toEqual({ kind: "table", command: "C:\\Program Files\\erdbpro-mcp.exe", args: ["a", "b"] });
  });

  it("removes only this server", () => {
    const text = upsertTomlServer('[mcp_servers.other]\ncommand = "x"\n', "erdbpro", launch);
    const after = removeTomlServer(text, "erdbpro");
    expect(after).toContain("[mcp_servers.other]");
    expect(readTomlServer(after, "erdbpro")).toBeNull();
  });

  it("reports inline definitions as unmanaged", () => {
    expect(readTomlServer('[mcp_servers]\nerdbpro = { command = "x" }\n', "erdbpro")).toEqual({ kind: "unmanaged" });
    expect(readTomlServer('[mcp_servers]\nerdbpro.command = "x"\n', "erdbpro")).toEqual({ kind: "unmanaged" });
  });
});

describe.skipIf(isWindows)("launcher shim", () => {
  it("writes an executable script at a stable path and rewrites it when the app moves", async () => {
    const first = await ensureLauncherShim({ command: "/Applications/Old App.app/bin/erdbpro-mcp", args: ["it's"] }, ctx());
    expect(first).toEqual({ command: shimPath(home), args: [] });
    expect(shimPath(home)).toBe(path.join(home, ".erdbpro", "bin", "erdbpro-cli-mcp"));
    const script = await fs.readFile(first.command, "utf8");
    expect(script).toContain(`exec '/Applications/Old App.app/bin/erdbpro-mcp' 'it'\\''s' "$@"`);
    expect((await fs.stat(first.command)).mode & 0o111).toBeTruthy();

    await ensureLauncherShim({ command: "/Applications/New.app/bin/erdbpro-mcp", args: [] }, ctx());
    expect(await fs.readFile(first.command, "utf8")).toContain("exec '/Applications/New.app/bin/erdbpro-mcp' \"$@\"");
  });

  it("keeps the real launcher on Windows", async () => {
    const launch = { command: "C:\\Program Files\\ERD\\erdbpro-mcp.exe", args: [] };
    expect(await ensureLauncherShim(launch, { home, platform: "win32" })).toBe(launch);
  });

  it("finds executables only when they can run", async () => {
    await fakeExecutable("claude");
    await fs.writeFile(path.join(bin, "codex"), "", { mode: 0o644 });
    expect(await findExecutable("claude", `/nowhere:${bin}`, "darwin")).toBe(path.join(bin, "claude"));
    expect(await findExecutable("codex", bin, "darwin")).toBeNull();
  });
});

describe.skipIf(isWindows)("client states and connect", () => {
  const launch = { command: "/home/u/.erdbpro/bin/erdbpro-cli-mcp", args: [] };

  it("reports clients that are not installed", async () => {
    expect((await getClientStates(launch, ctx())).map((c) => c.status)).toEqual(["not_installed", "not_installed"]);
  });

  it("uses the Claude Code CLI at user scope and replaces an outdated entry", async () => {
    const claude = await fakeExecutable("claude");
    await fs.writeFile(path.join(home, ".claude.json"), JSON.stringify({ mcpServers: { erdbpro: { command: "/old", args: [] } } }));
    const run = vi.fn<ConnectEnv["run"]>(async () => ({ stdout: "", stderr: "" }));
    const env = ctx(run);

    expect((await getClientStates(launch, env))[0].status).toBe("outdated");
    await connectClient("claude-code", launch, env);
    expect(run.mock.calls.map((call) => [call[0], call[1]])).toEqual([
      [claude, ["mcp", "remove", "--scope", "user", "erdbpro"]],
      [claude, ["mcp", "add", "--scope", "user", "erdbpro", "--", launch.command]],
    ]);
    expect(run.mock.calls[0]?.[2].env.PATH).toBe(bin);

    await fs.writeFile(path.join(home, ".claude.json"), JSON.stringify({ mcpServers: { erdbpro: { type: "stdio", command: launch.command, args: [] } } }));
    expect((await getClientStates(launch, env))[0].status).toBe("connected");
    expect(await fs.readFile(path.join(home, ".claude", "skills", "erdbpro", "SKILL.md"), "utf8")).toMatch(/^---\nname: erdbpro\n/);

    // A missing Skill makes a connected client outdated, so Update reinstalls it.
    await fs.rm(path.join(home, ".claude", "skills"), { recursive: true });
    expect((await getClientStates(launch, env))[0]).toMatchObject({ status: "outdated", detail: "The erdbpro Skill needs an update." });
  });

  it("explains a failing Claude Code command", async () => {
    await fakeExecutable("claude");
    const run = vi.fn(async () => { throw Object.assign(new Error("exit 1"), { stderr: "MCP server erdbpro already exists\nmore" }); });
    await expect(connectClient("claude-code", launch, ctx(run))).rejects.toThrow("Claude Code: MCP server erdbpro already exists");
  });

  it("writes Codex config.toml with a backup and removes the entry again", async () => {
    const codexDir = path.join(home, ".codex");
    await fs.mkdir(codexDir);
    await fs.writeFile(path.join(codexDir, "config.toml"), 'model = "gpt-5"\n');
    const env = ctx();

    expect((await getClientStates(launch, env))[1].status).toBe("not_connected");
    await connectClient("codex", launch, env);
    expect((await getClientStates(launch, env))[1].status).toBe("connected");
    expect(await fs.readFile(path.join(codexDir, "config.toml.erdbpro-backup"), "utf8")).toBe('model = "gpt-5"\n');

    expect(await fs.readFile(path.join(home, ".agents", "skills", "erdbpro", "references", "erd-design.md"), "utf8")).toContain("# ERD design defaults");

    await disconnectClient("codex", env);
    expect(await fs.stat(path.join(home, ".agents", "skills", "erdbpro")).catch(() => null)).toBeNull();
    const text = await fs.readFile(path.join(codexDir, "config.toml"), "utf8");
    expect(text).toContain('model = "gpt-5"');
    expect(text).not.toContain("erdbpro");
  });

  it("refuses to edit an inline Codex definition", async () => {
    const codexDir = path.join(home, ".codex");
    await fs.mkdir(codexDir);
    await fs.writeFile(path.join(codexDir, "config.toml"), '[mcp_servers]\nerdbpro = { command = "x" }\n');
    await expect(connectClient("codex", launch, ctx())).rejects.toThrow("Change it by hand");
  });
});

describe.skipIf(isWindows)("testLaunch", () => {
  it("starts a STDIO server and counts its tools", async () => {
    const require = createRequire(import.meta.url);
    const sdk = (file: string) => pathToFileURL(require.resolve(`@modelcontextprotocol/sdk/${file}`)).href;
    const script = path.join(home, "server.mjs");
    await fs.writeFile(script, [
      `import { McpServer } from ${JSON.stringify(sdk("server/mcp.js"))};`,
      `import { StdioServerTransport } from ${JSON.stringify(sdk("server/stdio.js"))};`,
      `const server = new McpServer({ name: "fake", version: "1.2.3" });`,
      `server.registerTool("a", { description: "a" }, async () => ({ content: [] }));`,
      `server.registerTool("b", { description: "b" }, async () => ({ content: [] }));`,
      `await server.connect(new StdioServerTransport());`,
    ].join("\n"));
    expect(await testLaunch({ command: process.execPath, args: [script] })).toEqual({ tools: 2, server: "fake 1.2.3" });
  });

  it("reports a server that does not start", async () => {
    await expect(testLaunch({ command: path.join(home, "missing"), args: [] })).rejects.toThrow("could not start");
  });
});

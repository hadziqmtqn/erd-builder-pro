import { execFile } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getInstallMode } from "../lib/config.js";
import { getSkillState, installSkill, readBundledSkill, removeSkill, skillTarget } from "./skill-install.js";

/** Desktop and CLI register the local STDIO server with AI clients on the same machine (ERD-008). */

export type McpLaunch = { command: string; args: string[] };
export type McpClientId = "claude-code" | "codex";
export type McpClientStatus = "connected" | "outdated" | "not_connected" | "not_installed" | "unmanaged";
export type McpClientState = { id: McpClientId; label: string; status: McpClientStatus; detail?: string };

export const MCP_CLIENT_IDS: McpClientId[] = ["claude-code", "codex"];
const LABELS: Record<McpClientId, string> = { "claude-code": "Claude Code", codex: "Codex" };

export class McpConnectError extends Error {}

export type ConnectEnv = {
  home: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** PATH used to find and run client CLIs. Apps started from Finder get a minimal PATH, so this adds the login shell's. */
  searchPath: () => Promise<string>;
  run: (file: string, args: string[], options: { env: NodeJS.ProcessEnv; timeout: number }) => Promise<{ stdout: string; stderr: string }>;
};

function isDevelopmentDesktop(): boolean {
  return getInstallMode() === "desktop" && process.env.NODE_ENV !== "production";
}

/** A development build registers under its own name so it never replaces the installed app's entry. */
export function mcpServerName(): string {
  return isDevelopmentDesktop() ? "erdbpro-dev" : "erdbpro";
}

/** The command the app itself starts for MCP: the bundled launcher, the CLI entry, or the dev launcher. */
export function getRuntimeMcpLaunch(): McpLaunch | null {
  const dev = isDevelopmentDesktop();
  const command = process.env.ERDBPRO_MCP_COMMAND || (dev ? process.execPath : "");
  if (!command) return null;
  const fallbackArgs = dev ? [path.resolve("scripts/dev-mcp-launcher.js")] : [];
  const args = JSON.parse(process.env.ERDBPRO_MCP_ARGS || JSON.stringify(fallbackArgs));
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== "string")) {
    throw new McpConnectError("The MCP launcher configuration is invalid.");
  }
  return { command, args };
}

const shQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

function shimFileName(): string {
  if (isDevelopmentDesktop()) return "erdbpro-dev-mcp";
  return getInstallMode() === "cli" ? "erdbpro-cli-mcp" : "erdbpro-mcp";
}

export function shimPath(home: string): string {
  return path.join(home, ".erdbpro", "bin", shimFileName());
}

export function shimScript(launch: McpLaunch): string {
  return `#!/bin/sh\n# Written by ERD Builder Pro each time it starts. Edits are overwritten.\nexec ${[launch.command, ...launch.args].map(shQuote).join(" ")} "$@"\n`;
}

/**
 * Clients store a fixed command. The app's own launcher path changes when the app is moved or the CLI package is
 * reinstalled, so clients get a shim at a fixed path that the app rewrites on every start. Windows clients cannot
 * start a script without a shell, and its installer path is stable, so Windows keeps the real launcher.
 */
export async function ensureLauncherShim(launch: McpLaunch, ctx: Pick<ConnectEnv, "home" | "platform">): Promise<McpLaunch> {
  if (ctx.platform === "win32") return launch;
  const file = shimPath(ctx.home);
  const content = shimScript(launch);
  const current = await fs.readFile(file, "utf8").catch(() => null);
  if (current !== content) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    await fs.writeFile(tmp, content, { mode: 0o755 });
    await fs.rename(tmp, file);
  }
  await fs.chmod(file, 0o755);
  return { command: file, args: [] };
}

// ── Finding client CLIs ──────────────────────────────────────────────

const PATH_MARKER = "__ERDBPRO_PATH__";

function loginShellPath(): Promise<string> {
  const shell = process.env.SHELL || "/bin/sh";
  return new Promise((resolve) => {
    execFile(shell, ["-ilc", `printf '${PATH_MARKER}%s${PATH_MARKER}' "$PATH"`], { timeout: 5000 }, (_error, stdout) => {
      const match = typeof stdout === "string" ? stdout.match(new RegExp(`${PATH_MARKER}(.*)${PATH_MARKER}`)) : null;
      resolve(match?.[1] ?? "");
    });
  });
}

let cachedSearchPath: Promise<string> | null = null;

function defaultSearchPath(home: string, platform: NodeJS.Platform): Promise<string> {
  if (!cachedSearchPath) {
    cachedSearchPath = (async () => {
      const delimiter = platform === "win32" ? ";" : ":";
      const shellPath = platform === "win32" ? "" : await loginShellPath();
      const extra = platform === "win32"
        ? [path.join(home, ".local", "bin"), path.join(process.env.APPDATA || "", "npm")]
        : [path.join(home, ".local", "bin"), path.join(home, ".claude", "local"), "/opt/homebrew/bin", "/usr/local/bin"];
      const dirs = [shellPath, process.env.PATH || "", extra.join(delimiter)]
        .join(delimiter).split(delimiter).filter(Boolean);
      return [...new Set(dirs)].join(delimiter);
    })();
  }
  return cachedSearchPath;
}

export function createConnectEnv(): ConnectEnv {
  const home = os.homedir();
  const platform = process.platform;
  return {
    home,
    platform,
    env: process.env,
    searchPath: () => defaultSearchPath(home, platform),
    run: (file, args, options) => new Promise((resolve, reject) => {
      const windowsScript = platform === "win32" && /\.(cmd|bat)$/i.test(file);
      const quote = (value: string) => (/[\s"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
      const [bin, binArgs] = windowsScript
        ? [process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${[file, ...args].map(quote).join(" ")}"`]]
        : [file, args];
      execFile(bin, binArgs, { ...options, windowsHide: true, windowsVerbatimArguments: windowsScript }, (error, stdout, stderr) => {
        if (error) reject(Object.assign(error, { stdout, stderr }));
        else resolve({ stdout: String(stdout), stderr: String(stderr) });
      });
    }),
  };
}

export async function findExecutable(name: string, searchPath: string, platform: NodeJS.Platform): Promise<string | null> {
  const delimiter = platform === "win32" ? ";" : ":";
  const extensions = platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
  for (const dir of searchPath.split(delimiter).filter(Boolean)) {
    for (const ext of extensions) {
      const candidate = path.join(dir, name + ext);
      try {
        await fs.access(candidate, platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK);
        if ((await fs.stat(candidate)).isFile()) return candidate;
      } catch {
        // not here
      }
    }
  }
  return null;
}

const sameLaunch = (entry: { command?: unknown; args?: unknown } | null | undefined, launch: McpLaunch) =>
  entry?.command === launch.command
  && JSON.stringify(Array.isArray(entry?.args) ? entry.args : []) === JSON.stringify(launch.args);

// ── Claude Code ──────────────────────────────────────────────────────

function claudeConfigFile(ctx: ConnectEnv): string {
  const dir = ctx.env.CLAUDE_CONFIG_DIR;
  return dir ? path.join(dir, ".claude.json") : path.join(ctx.home, ".claude.json");
}

async function readClaudeEntry(ctx: ConnectEnv, name: string) {
  const text = await fs.readFile(claudeConfigFile(ctx), "utf8").catch(() => null);
  if (!text) return null;
  try {
    return (JSON.parse(text)?.mcpServers?.[name] as { command?: unknown; args?: unknown } | undefined) ?? null;
  } catch {
    return null;
  }
}

async function runClaude(ctx: ConnectEnv, args: string[]) {
  const searchPath = await ctx.searchPath();
  const claude = await findExecutable("claude", searchPath, ctx.platform);
  if (!claude) throw new McpConnectError("Claude Code was not found on this computer.");
  try {
    return await ctx.run(claude, args, { env: { ...ctx.env, PATH: searchPath }, timeout: 30_000 });
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new McpConnectError(stderr ? `Claude Code: ${stderr.split("\n")[0]}` : "Claude Code could not update its MCP servers.");
  }
}

// ── Codex (config.toml) ──────────────────────────────────────────────

function codexHome(ctx: ConnectEnv): string {
  return ctx.env.CODEX_HOME || path.join(ctx.home, ".codex");
}

type TomlServer = { kind: "table"; command?: string; args: string[] } | { kind: "unmanaged" } | null;

const HEADER = /^\s*\[\[?\s*([^\]]*?)\s*\]\]?\s*(?:#.*)?$/;
const normalizeKey = (key: string) => key.split(".").map((part) => part.trim().replace(/^"(.*)"$|^'(.*)'$/, "$1$2")).join(".");

function tomlStrings(source: string): string[] {
  const values: string[] = [];
  for (const match of source.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)) {
    values.push(match[1] !== undefined ? JSON.parse(`"${match[1]}"`) : match[2]);
  }
  return values;
}

/** Line ranges of the tables that belong to one MCP server: `[mcp_servers.<name>]` and its subtables. */
function serverTableRanges(lines: string[], name: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let start = -1;
  lines.forEach((line, index) => {
    const header = line.match(HEADER);
    if (!header) return;
    if (start >= 0) {
      ranges.push([start, index]);
      start = -1;
    }
    const key = normalizeKey(header[1]);
    if (key === `mcp_servers.${name}` || key.startsWith(`mcp_servers.${name}.`)) start = index;
  });
  if (start >= 0) ranges.push([start, lines.length]);
  return ranges;
}

/** Finds `<name> = {...}` or `<name>.command = ...` written inside a `[mcp_servers]` table, which this code does not edit. */
function hasInlineServer(lines: string[], name: string): boolean {
  let inServers = false;
  const own = new RegExp(`^\\s*(?:"${name}"|'${name}'|${name})\\s*[.=]`);
  return lines.some((line) => {
    const header = line.match(HEADER);
    if (header) {
      inServers = normalizeKey(header[1]) === "mcp_servers";
      return false;
    }
    return inServers && own.test(line);
  });
}

export function readTomlServer(text: string, name: string): TomlServer {
  const lines = text.split(/\r?\n/);
  if (hasInlineServer(lines, name)) return { kind: "unmanaged" };
  const main = serverTableRanges(lines, name).find(([start]) => normalizeKey(lines[start].match(HEADER)![1]) === `mcp_servers.${name}`);
  if (!main) return null;
  const body = lines.slice(main[0] + 1, main[1]).join("\n");
  const command = body.match(/^\s*command\s*=\s*(".*"|'.*')\s*(?:#.*)?$/m);
  const args = body.match(/^\s*args\s*=\s*\[([\s\S]*?)\]/m);
  return { kind: "table", command: command ? tomlStrings(command[1])[0] : undefined, args: args ? tomlStrings(args[1]) : [] };
}

export function removeTomlServer(text: string, name: string): string {
  const lines = text.split(/\r?\n/);
  const ranges = serverTableRanges(lines, name);
  if (!ranges.length) return text;
  const kept = lines.filter((_, index) => !ranges.some(([start, end]) => index >= start && index < end));
  return kept.join("\n").replace(/\n{3,}/g, "\n\n");
}

export function upsertTomlServer(text: string, name: string, launch: McpLaunch): string {
  const block = [
    `[mcp_servers.${name}]`,
    `command = ${JSON.stringify(launch.command)}`,
    `args = [${launch.args.map((arg) => JSON.stringify(arg)).join(", ")}]`,
  ].join("\n");
  const rest = removeTomlServer(text, name).replace(/\s+$/, "");
  return `${rest ? `${rest}\n\n` : ""}${block}\n`;
}

async function writeCodexConfig(ctx: ConnectEnv, update: (text: string) => string) {
  const file = path.join(codexHome(ctx), "config.toml");
  const current = await fs.readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  if (readTomlServer(current, mcpServerName())?.kind === "unmanaged") {
    throw new McpConnectError(`Codex config.toml defines "${mcpServerName()}" in a form this app does not edit. Change it by hand.`);
  }
  const next = update(current);
  if (next === current) return;
  await fs.mkdir(path.dirname(file), { recursive: true });
  if (current) await fs.writeFile(`${file}.erdbpro-backup`, current);
  const tmp = `${file}.tmp-${process.pid}`;
  await fs.writeFile(tmp, next);
  await fs.rename(tmp, file);
}

// ── Public operations ────────────────────────────────────────────────

export async function getClientStates(launch: McpLaunch, ctx: ConnectEnv): Promise<McpClientState[]> {
  const name = mcpServerName();
  const searchPath = await ctx.searchPath();

  const claudeInstalled = Boolean(await findExecutable("claude", searchPath, ctx.platform));
  const claudeEntry = claudeInstalled ? await readClaudeEntry(ctx, name) : null;
  const claude: McpClientState = {
    id: "claude-code",
    label: LABELS["claude-code"],
    status: !claudeInstalled ? "not_installed" : !claudeEntry ? "not_connected" : sameLaunch(claudeEntry, launch) ? "connected" : "outdated",
  };

  const codexInstalled = Boolean(await findExecutable("codex", searchPath, ctx.platform))
    || await fs.stat(codexHome(ctx)).then((stat) => stat.isDirectory(), () => false);
  let codex: McpClientState = { id: "codex", label: LABELS.codex, status: "not_installed" };
  if (codexInstalled) {
    const text = await fs.readFile(path.join(codexHome(ctx), "config.toml"), "utf8").catch(() => "");
    const entry = readTomlServer(text, name);
    codex = {
      ...codex,
      status: !entry ? "not_connected" : entry.kind === "unmanaged" ? "unmanaged" : sameLaunch(entry, launch) ? "connected" : "outdated",
    };
  }
  // A connected client whose erdbpro Skill is missing or older than this app reads as outdated, so Update reinstalls it.
  const bundled = await readBundledSkill(name);
  const withSkill = async (state: McpClientState): Promise<McpClientState> => {
    if (state.status !== "connected") return state;
    const skill = await getSkillState(skillTarget(state.id, name, ctx), bundled);
    return skill === "missing" || skill === "outdated" ? { ...state, status: "outdated", detail: "The erdbpro Skill needs an update." } : state;
  };
  return [await withSkill(claude), await withSkill(codex)];
}

export async function connectClient(id: McpClientId, launch: McpLaunch, ctx: ConnectEnv): Promise<void> {
  const name = mcpServerName();
  if (id === "claude-code") {
    if (await readClaudeEntry(ctx, name)) await runClaude(ctx, ["mcp", "remove", "--scope", "user", name]);
    await runClaude(ctx, ["mcp", "add", "--scope", "user", name, "--", launch.command, ...launch.args]);
  } else {
    await writeCodexConfig(ctx, (text) => upsertTomlServer(text, name, launch));
  }
  try {
    await installSkill(skillTarget(id, name, ctx), await readBundledSkill(name));
  } catch (error) {
    throw new McpConnectError(`The MCP server was connected, but the erdbpro Skill could not be installed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function disconnectClient(id: McpClientId, ctx: ConnectEnv): Promise<void> {
  const name = mcpServerName();
  if (id === "claude-code") {
    if (await readClaudeEntry(ctx, name)) await runClaude(ctx, ["mcp", "remove", "--scope", "user", name]);
  } else {
    await writeCodexConfig(ctx, (text) => removeTomlServer(text, name));
  }
  await removeSkill(skillTarget(id, name, ctx));
}

/** Starts the server the way a client would and lists its tools. */
export async function testLaunch(launch: McpLaunch, timeoutMs = 30_000): Promise<{ tools: number; server?: string }> {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const transport = new StdioClientTransport({ command: launch.command, args: launch.args, stderr: "pipe" });
  const client = new Client({ name: "erdbpro-connection-test", version: "1.0.0" });
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      (async () => {
        await client.connect(transport);
        const { tools } = await client.listTools();
        const info = client.getServerVersion();
        return { tools: tools.length, server: info ? `${info.name} ${info.version}` : undefined };
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new McpConnectError("The MCP server did not answer within 30 seconds.")), timeoutMs);
      }),
    ]);
    return result;
  } catch (error) {
    if (error instanceof McpConnectError) throw error;
    throw new McpConnectError(`The MCP server could not start: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
    await client.close().catch(() => undefined);
  }
}

import fs from "node:fs/promises";
import path from "node:path";
import type { ConnectEnv, McpClientId } from "./client-connect.js";

/**
 * The erdbpro Skill (ERD-009.2): SKILL.md plus references/, shipped next to the server
 * (server/mcp/skill in source, dist-server/skill in a build) and copied into each AI client's skills folder.
 */

/** Marks a skills folder written by ERD Builder Pro. Folders without it belong to the user and are never touched. */
export const SKILL_MARKER = ".erdbpro-managed";

export function bundledSkillDir(): string {
  return process.env.ERDBPRO_SKILL_DIR || path.join(import.meta.dirname, "skill");
}

/** Claude Code reads ~/.claude/skills (or CLAUDE_CONFIG_DIR/skills); Codex reads the shared ~/.agents/skills. */
export function skillTarget(id: McpClientId, name: string, ctx: Pick<ConnectEnv, "home" | "env">): string {
  if (id === "claude-code") return path.join(ctx.env.CLAUDE_CONFIG_DIR || path.join(ctx.home, ".claude"), "skills", name);
  return path.join(ctx.home, ".agents", "skills", name);
}

async function listFiles(dir: string, base = dir): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, base) : entry.isFile() ? [path.relative(base, full)] : [];
  }));
  return nested.flat().sort();
}

/** The bundled files, with the frontmatter name set to the installed folder name (erdbpro-dev for a development build). */
export async function readBundledSkill(name: string, source = bundledSkillDir()): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const file of await listFiles(source)) {
    let text = await fs.readFile(path.join(source, file), "utf8");
    if (file === "SKILL.md") text = text.replace(/^name: .*$/m, `name: ${name}`);
    files.set(file, text);
  }
  if (!files.has("SKILL.md")) throw new Error(`SKILL.md is missing from ${source}`);
  return files;
}

export type SkillState = "installed" | "outdated" | "missing" | "unmanaged";

export async function getSkillState(target: string, bundled: Map<string, string>): Promise<SkillState> {
  if (!(await fs.stat(target).then((stat) => stat.isDirectory(), () => false))) return "missing";
  if (!(await fs.stat(path.join(target, SKILL_MARKER)).then(() => true, () => false))) return "unmanaged";
  const installed = (await listFiles(target)).filter((file) => file !== SKILL_MARKER);
  if (installed.length !== bundled.size) return "outdated";
  for (const [file, text] of bundled) {
    if ((await fs.readFile(path.join(target, file), "utf8").catch(() => null)) !== text) return "outdated";
  }
  return "installed";
}

/** Writes the skill into a fresh folder, then swaps it in, so a client never reads a half-written skill. */
export async function installSkill(target: string, bundled: Map<string, string>): Promise<void> {
  const state = await getSkillState(target, bundled);
  if (state === "unmanaged" || state === "installed") return;
  const staging = `${target}.tmp-${process.pid}`;
  await fs.rm(staging, { recursive: true, force: true });
  for (const [file, text] of bundled) {
    await fs.mkdir(path.dirname(path.join(staging, file)), { recursive: true });
    await fs.writeFile(path.join(staging, file), text);
  }
  await fs.writeFile(path.join(staging, SKILL_MARKER), "Installed by ERD Builder Pro. It is replaced when the app updates; edit a copy under another name instead.\n");
  await fs.rm(target, { recursive: true, force: true });
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.rename(staging, target);
}

export async function removeSkill(target: string): Promise<void> {
  if (await fs.stat(path.join(target, SKILL_MARKER)).then(() => true, () => false)) {
    await fs.rm(target, { recursive: true, force: true });
  }
}

/** After an app update, brings every skill folder the app installed earlier up to date. Folders it did not install are left alone. */
export async function refreshInstalledSkills(name: string, ctx: Pick<ConnectEnv, "home" | "env">, ids: McpClientId[]): Promise<void> {
  const bundled = await readBundledSkill(name);
  for (const id of ids) {
    const target = skillTarget(id, name, ctx);
    if (await getSkillState(target, bundled) === "outdated") await installSkill(target, bundled);
  }
}

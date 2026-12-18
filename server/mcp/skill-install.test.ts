import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SKILL_MARKER, getSkillState, installSkill, readBundledSkill, refreshInstalledSkills, removeSkill, skillTarget } from "./skill-install";

let home: string;
beforeEach(async () => { home = await fs.mkdtemp(path.join(os.tmpdir(), "erdbpro-skill-")); });
afterEach(async () => { await fs.rm(home, { recursive: true, force: true }); });

describe("erdbpro Skill files", () => {
  it("ships SKILL.md with frontmatter and the three references", async () => {
    const files = await readBundledSkill("erdbpro");
    expect([...files.keys()]).toEqual(["SKILL.md", "references/erd-design.md", "references/flowchart-design.md", "references/notes-spec.md"]);
    const skill = files.get("SKILL.md")!;
    expect(skill).toMatch(/^---\nname: erdbpro\ndescription: .{50,1024}\n---\n/);
    expect(skill.split("\n").length).toBeLessThan(500);
  });

  it("names only tools the MCP servers register", async () => {
    const skill = [...(await readBundledSkill("erdbpro")).values()].join("\n");
    const named = new Set([...skill.matchAll(/`((?:workspace|document|history|db)_[a-z_]+)`/g)].map(match => match[1]));
    const registered = new Set<string>();
    for (const file of ["tools.ts", "write-tools.ts", "public-tools.ts", "public-router.ts"]) {
      const source = await fs.readFile(path.join(import.meta.dirname, file), "utf8");
      for (const match of source.matchAll(/"((?:workspace|document|history|db)_[a-z_]+)"/g)) registered.add(match[1]);
    }
    expect([...named].filter(name => !registered.has(name))).toEqual([]);
  });

  it("renames the skill for a development build", async () => {
    expect((await readBundledSkill("erdbpro-dev")).get("SKILL.md")).toMatch(/^---\nname: erdbpro-dev\n/);
  });
});

describe("installing the Skill", () => {
  it("installs, detects drift, and updates only folders it manages", async () => {
    const bundled = await readBundledSkill("erdbpro");
    const target = skillTarget("claude-code", "erdbpro", { home, env: {} });
    expect(target).toBe(path.join(home, ".claude", "skills", "erdbpro"));
    expect(skillTarget("claude-code", "erdbpro", { home, env: { CLAUDE_CONFIG_DIR: "/cfg" } })).toBe(path.join("/cfg", "skills", "erdbpro"));
    expect(skillTarget("codex", "erdbpro", { home, env: {} })).toBe(path.join(home, ".agents", "skills", "erdbpro"));

    expect(await getSkillState(target, bundled)).toBe("missing");
    await installSkill(target, bundled);
    expect(await getSkillState(target, bundled)).toBe("installed");

    await fs.writeFile(path.join(target, "SKILL.md"), "old");
    expect(await getSkillState(target, bundled)).toBe("outdated");
    await refreshInstalledSkills("erdbpro", { home, env: {} }, ["claude-code", "codex"]);
    expect(await getSkillState(target, bundled)).toBe("installed");
    // Refreshing never creates a skill the user did not connect.
    expect(await getSkillState(skillTarget("codex", "erdbpro", { home, env: {} }), bundled)).toBe("missing");

    await removeSkill(target);
    expect(await getSkillState(target, bundled)).toBe("missing");
  });

  it("leaves a folder the user wrote alone", async () => {
    const bundled = await readBundledSkill("erdbpro");
    const target = skillTarget("claude-code", "erdbpro", { home, env: {} });
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(path.join(target, "SKILL.md"), "mine");
    expect(await getSkillState(target, bundled)).toBe("unmanaged");
    await installSkill(target, bundled);
    await removeSkill(target);
    expect(await fs.readFile(path.join(target, "SKILL.md"), "utf8")).toBe("mine");
    expect(await fs.stat(path.join(target, SKILL_MARKER)).catch(() => null)).toBeNull();
  });
});

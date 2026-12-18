import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ sso: true, login: { allowed: true } as any, capability: true, superAdmin: false }));
vi.mock("../lib/config.js", () => ({ isSsoAuthMode: () => state.sso, isLocalPostgres: () => true }));
vi.mock("../lib/prisma.js", () => ({
  prisma: {
    user: { findUnique: async () => ({ isSuperAdmin: state.superAdmin }) },
    teamMember: { findFirst: async () => ({ teamId: "team-1" }) },
  },
}));
vi.mock("../routes/teams/service.js", () => ({ canAccessTeam: async () => true, canUserLogin: async () => state.login }));
vi.mock("../lib/cloud-capability.js", () => ({ hasActiveCloudCapability: async () => state.capability }));

import { currentTeamScope } from "../lib/team-scope.js";
import { publicWriteContext } from "./public-write.js";

const ctx = publicWriteContext("user-1", "client-1", async () => "Agent", new URL("https://app.example.test/"));

describe("Public MCP write context", () => {
  beforeEach(() => {
    Object.assign(state, { sso: true, login: { allowed: true }, capability: true, superAdmin: false });
  });

  it("refuses a feature the Team's Cloud plan lacks", async () => {
    state.capability = false;
    await expect(ctx.inWorkspace("user-1", "team-1", ["erd"], async () => "written")).rejects.toThrow(/Cloud plan/);
  });

  it("refuses a user the app would not sign in, even as a former SuperAdmin on Cloud", async () => {
    state.login = { allowed: false, code: "MEMBER_INACTIVE" };
    state.superAdmin = true;
    await expect(ctx.inWorkspace("user-1", null, ["notes"], async () => "written")).rejects.toThrow(/cannot use ERD Builder Pro/);
  });

  it("keys Always allow to the OAuth client and links the approval page", async () => {
    expect(await ctx.agent()).toEqual({ key: "client-1", label: "Agent" });
    expect(ctx.bindToAgent).toBe(true);
    expect(ctx.approvalUrl!("p-1")).toBe("https://app.example.test/mcp/approvals/p-1");
  });

  it("runs the write inside the chosen workspace", async () => {
    expect(await ctx.inWorkspace("user-1", "team-1", ["notes"], async () => currentTeamScope())).toEqual({ mode: "team", teamId: "team-1" });
    expect(await ctx.inWorkspace("user-1", null, ["notes"], async () => currentTeamScope())).toEqual({ mode: "personal", teamId: null });
  });
});

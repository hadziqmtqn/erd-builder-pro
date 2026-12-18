import { randomUUID } from "node:crypto";
import { isSsoAuthMode } from "../lib/config.js";
import { hasActiveCloudCapability } from "../lib/cloud-capability.js";
import { prisma } from "../lib/prisma.js";
import { runWithTeamScope } from "../lib/team-scope.js";
import { canAccessTeam, canUserLogin } from "../routes/teams/service.js";
import type { WriteToolContext } from "./write-tools.js";

// ERD-009: Public MCP writes on the Web App (local OAuth only). Nothing here trusts the agent: the workspace, the
// user's access, and the Team's plan are read from the server on every propose and every apply.

export const MCP_READ_SCOPE = "mcp:read";
export const MCP_WRITE_SCOPE = "mcp:write";

const CLOUD_CAPABILITY: Record<string, string> = { notes: "notes", flowcharts: "flowcharts", erd: "erd_builder" };

const notFound = () => new Error("Workspace not found");

function db() {
  if (!prisma) throw new Error("Database connection not available");
  return prisma as any;
}

/** The workspaces this user may write to now: Personal, and every active Team that passes its access check. */
export async function listPublicWorkspaces(userId: string) {
  const memberships = await db().teamMember.findMany({
    where: { userId, status: "active", team: { is: { status: "active", type: { not: "personal" } } } },
    select: { role: true, team: { select: { id: true, name: true } } },
  });
  const teams = await Promise.all(memberships.map(async (membership: any) =>
    await canAccessTeam(membership.team.id, userId, false)
      ? { workspace: membership.team.id, name: membership.team.name, type: "team", role: membership.role }
      : null,
  ));
  return { workspaces: [{ workspace: "personal", name: "Personal", type: "personal" }, ...teams.filter(Boolean)] };
}

/** "personal" or nothing is the Personal workspace; a Team ID must be one the user may access right now. */
export async function resolvePublicWorkspace(userId: string, workspace: string | undefined): Promise<string | null> {
  if (!workspace || workspace === "personal") return null;
  const membership = await db().teamMember.findFirst({
    where: { userId, teamId: workspace, status: "active", team: { is: { type: { not: "personal" } } } },
    select: { teamId: true },
  });
  // A missing, locked, or someone else's Team all read the same, so the agent learns nothing about it.
  if (!membership || !(await canAccessTeam(workspace, userId, false))) throw notFound();
  return workspace;
}

/** The same sign-in rule the app's session check applies: a member blocked from the app is blocked here too. */
async function assertUserMayWork(userId: string) {
  const user = await db().user.findUnique({ where: { id: userId }, select: { isSuperAdmin: true } });
  if (!user) throw notFound();
  if (user.isSuperAdmin && !isSsoAuthMode()) return;
  const access = await canUserLogin(userId);
  if (!access.allowed) throw new Error("Your account cannot use ERD Builder Pro right now. Ask your administrator.");
}

export function publicWriteContext(userId: string, clientId: string, clientLabel: () => Promise<string | null>, appUrl: URL): WriteToolContext {
  return {
    // One HTTP request is one MCP server here; the OAuth client is the stable identity.
    sessionId: randomUUID(),
    userId: async () => userId,
    resolveWorkspace: resolvePublicWorkspace,
    async inWorkspace(user, teamId, features, fn) {
      await assertUserMayWork(user);
      if (teamId) await resolvePublicWorkspace(user, teamId);
      return runWithTeamScope({ mode: teamId ? "team" : "personal", teamId }, async () => {
        for (const feature of features) {
          if (!(await hasActiveCloudCapability(CLOUD_CAPABILITY[feature] ?? feature))) {
            throw new Error("This feature is not included in this Team's Cloud plan.");
          }
        }
        return fn();
      });
    },
    agent: async () => ({ key: clientId, label: await clientLabel() }),
    bindToAgent: true,
    approvalUrl: id => new URL(`/mcp/approvals/${id}`, appUrl).href,
  };
}

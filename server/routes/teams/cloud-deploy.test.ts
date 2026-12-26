import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ db: { teamMember: { findMany: vi.fn(), findFirst: vi.fn() } } }));
vi.mock("../../lib/prisma.js", () => ({ prisma: mocks.db }));

const { membershipProvisioningSignature, teamProvisioningSignature } = await import("../../lib/team-provisioning.js");
const { listLockedTeams, listTeams } = await import("./service.js");

const at = new Date("2026-01-01T00:00:00.000Z");
let directory: string;

function cloudTeam(status: string) {
  const team = { id: "team-1", status, createdAt: at, cloudEntitlement: '{"revision":"a"}' };
  const members = ["owner", "colleague"].map((userId) => {
    const member = { id: `member-${userId}`, teamId: team.id, userId, role: userId === "owner" ? "manager" : "staff", status: "active", joinedAt: at };
    return { ...member, provisioningSignature: membershipProvisioningSignature(member), user: { id: userId, email: `${userId}@example.test`, name: userId } };
  });
  return { ...team, name: "Team", type: "team", ssoOrganizationId: "organization-1", provisioningSignature: teamProvisioningSignature(team), members };
}

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "erd-cloud-deploy-"));
  vi.stubEnv("ERDBPRO_INSTALLATION_IDENTITY_FILE", path.join(directory, "installation-identity.json"));
  vi.stubEnv("DATABASE_URL", "postgresql://localhost/erd");
  vi.stubEnv("ERD_INSTALL_MODE", "");
  vi.stubEnv("AUTH_MODE", "sso");
  vi.stubEnv("SSO_ISSUER_URL", "https://account.example.test");
  vi.stubEnv("CLOUD_WEBHOOK_SECRET", "test-webhook-secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe("Cloud Teams after a deploy (BUG-170)", () => {
  it.each([
    ["an active Team", "active", listTeams],
    ["a locked Team", "locked", listLockedTeams],
  ] as const)("keeps %s with two members listed without a new sign-in", async (_name, status, list) => {
    const team = cloudTeam(status);
    mocks.db.teamMember.findMany.mockResolvedValue([{ role: "manager", team }]);
    mocks.db.teamMember.findFirst.mockResolvedValue({ role: "manager" });
    rmSync(path.join(directory, "installation-identity.json"), { force: true });

    expect((await list("owner", false)).map((value: any) => value.id)).toEqual(["team-1"]);
  });
});

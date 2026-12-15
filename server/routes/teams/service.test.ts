import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ssoMode: vi.fn(() => false),
  notify: vi.fn(),
  localPostgres: vi.fn(() => true),
  provisionedTeam: false,
  provisionedMembership: vi.fn((member: { teamId: string }) => false),
  database: {
    team: { findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() },
    teamMember: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    user: { findUnique: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    session: { deleteMany: vi.fn() },
    teamAuditEvent: { create: vi.fn() },
  },
  license: {
    getStored: vi.fn(() => ({ lastCheckedAt: new Date().toISOString() })),
    verifyStored: vi.fn(() => ({ entitlement: { maxTeams: 10, maxMembers: 10 } })),
    check: vi.fn(async () => ({ entitlement: { maxTeams: 10, maxMembers: 10 } })),
    LicenseClientError: class MockLicenseClientError extends Error {
      constructor(public readonly code: string, public readonly status = 503) { super(code); }
    },
  },
}));

vi.mock("../../lib/config.js", () => ({ isLocalPostgres: mocks.localPostgres, isSsoAuthMode: mocks.ssoMode }));
vi.mock("../../lib/prisma.js", () => ({ prisma: mocks.database }));
vi.mock("../../lib/team-notifications.js", () => ({ notifyTeamMember: mocks.notify }));
vi.mock("../../lib/team-provisioning.js", () => ({
  isProvisionedTeam: () => mocks.provisionedTeam,
  isProvisionedMembership: mocks.provisionedMembership,
  membershipProvisioningSignature: () => "signature",
  teamProvisioningSignature: () => "signature",
}));
vi.mock("../../lib/license-client.js", () => ({
  checkSelfHostInstanceLicense: mocks.license.check,
  getStoredInstanceLicense: mocks.license.getStored,
  verifyStoredInstanceLicense: mocks.license.verifyStored,
  LicenseClientError: mocks.license.LicenseClientError,
}));

const teams = await import("./service.js");
beforeEach(() => {
  vi.resetAllMocks();
  mocks.ssoMode.mockReturnValue(false);
  mocks.localPostgres.mockReturnValue(true);
  mocks.provisionedTeam = false;
  mocks.provisionedMembership.mockReturnValue(false);
  mocks.license.getStored.mockReturnValue({ lastCheckedAt: new Date().toISOString() });
  mocks.license.verifyStored.mockReturnValue({ entitlement: { maxTeams: 10, maxMembers: 10 } });
  mocks.license.check.mockResolvedValue({ entitlement: { maxTeams: 10, maxMembers: 10 } });
    mocks.license.verifyStored.mockReturnValue({ entitlement: { maxTeams: 10, maxMembers: 10 } });
  mocks.database.$transaction.mockImplementation(async (operation) => operation(mocks.database));
  mocks.database.$queryRaw.mockResolvedValue([{ locked: 1 }]);
  mocks.database.team.count.mockResolvedValue(0);
  mocks.database.teamMember.findMany.mockResolvedValue([]);
});

describe("Team integrity", () => {
  it.each(["team signature", "membership signature", "capacity", "license"])("fails closed for content access with invalid %s", async (failure) => {
    mocks.provisionedTeam = true;
    mocks.provisionedMembership.mockReturnValue(true);
    mocks.database.teamMember.findFirst.mockResolvedValue({ teamId: "team-1", userId: "user-1", status: "active" });
    mocks.database.team.findUnique.mockResolvedValue({ id: "team-1", type: "team", status: "active", members: [{ teamId: "team-1", status: "active" }] });
    mocks.database.team.count.mockResolvedValue(1);
    mocks.database.teamMember.findMany.mockResolvedValue([{ userId: "user-1" }]);
    await expect(teams.canAccessTeam("team-1", "user-1", false)).resolves.toBe(true);

    if (failure === "team signature") mocks.provisionedTeam = false;
    if (failure === "membership signature") mocks.provisionedMembership.mockReturnValue(false);
    if (failure === "capacity") mocks.database.team.count.mockResolvedValue(11);
    if (failure === "license") mocks.license.verifyStored.mockImplementation(() => { throw new mocks.license.LicenseClientError("LICENSE_EXPIRED", 403); });

    await expect(teams.canAccessTeam("team-1", "user-1", false)).resolves.toBe(false);
  });

  it("lists locally provisioned Teams in Cloud SSO mode without a self-host instance license", async () => {
    mocks.ssoMode.mockReturnValue(true);
    mocks.database.team.findMany.mockResolvedValue([]);

    await expect(teams.listTeams("cloud-admin", true)).resolves.toEqual([]);
    expect(mocks.database.team.findMany).toHaveBeenCalledOnce();

    mocks.ssoMode.mockReturnValue(false);
  });

  it("answers Self-host only before asking for a license on Desktop and CLI (BUG-068)", async () => {
    mocks.localPostgres.mockReturnValue(false);
    mocks.license.getStored.mockReturnValue(null);

    await expect(teams.listTeams("desktop-admin", true)).rejects.toMatchObject({ code: "SELF_HOST_ONLY", status: 404 });
    expect(mocks.license.getStored).not.toHaveBeenCalled();
  });

  it("still asks an unlicensed Self-host for a license (SH-007)", async () => {
    mocks.license.getStored.mockReturnValue(null);

    await expect(teams.listTeams("self-host-admin", true)).rejects.toMatchObject({ code: "INSTANCE_LICENSE_REQUIRED", status: 403 });
  });

  it("does not let a Manager deactivate their own Team membership", async () => {
    await expect(teams.removeMember("team-1", "manager-1", "manager-1", false)).rejects.toMatchObject({ code: "CANNOT_REMOVE_SELF" });
    expect(mocks.database.teamMember.findFirst).not.toHaveBeenCalled();
  });

  it("does not expose a locked SSO Team as the active workspace", async () => {
    mocks.ssoMode.mockReturnValue(true);
    mocks.database.teamMember.findMany.mockResolvedValue([{ teamId: "locked-team", userId: "user-1", status: "active" }]);
    mocks.database.teamMember.findFirst.mockResolvedValue({ teamId: "locked-team", userId: "user-1", status: "active" });
    mocks.database.team.findUnique.mockResolvedValue({ id: "locked-team", type: "team", status: "locked", members: [] });

    await expect(teams.canUserLogin("user-1")).resolves.toEqual({ allowed: true });
    mocks.ssoMode.mockReturnValue(false);
  });

  it("lists the member's locked Cloud Teams for the switcher notice while content access stays closed (BUG-124)", async () => {
    mocks.ssoMode.mockReturnValue(true);
    mocks.provisionedTeam = true;
    mocks.provisionedMembership.mockReturnValue(true);
    const lockedTeam = { id: "locked-team", name: "Acme", type: "team", status: "locked", members: [{ teamId: "locked-team", userId: "user-1", status: "active" }] };
    mocks.database.teamMember.findMany.mockResolvedValue([
      { userId: "user-1", role: "manager", status: "active", team: lockedTeam },
      { userId: "user-1", role: "staff", status: "active", team: { ...lockedTeam, id: "active-team", status: "active" } },
      { userId: "user-1", role: "staff", status: "active", team: { ...lockedTeam, id: "personal", type: "personal" } },
    ]);

    await expect(teams.listLockedTeams("user-1")).resolves.toEqual([{ id: "locked-team", name: "Acme", canManage: true, manageUrl: undefined }]);
    expect(mocks.database.teamMember.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "user-1", status: "active" } }));

    mocks.database.teamMember.findFirst.mockResolvedValue({ teamId: "locked-team", userId: "user-1", status: "active" });
    mocks.database.team.findUnique.mockResolvedValue(lockedTeam);
    await expect(teams.canAccessTeam("locked-team", "user-1", false)).resolves.toBe(false);

    mocks.provisionedTeam = false;
    await expect(teams.listLockedTeams("user-1")).resolves.toEqual([]);

    mocks.ssoMode.mockReturnValue(false);
    await expect(teams.listLockedTeams("user-1")).resolves.toEqual([]);
  });

  it("revokes a removed member's access to their Team without affecting Personal access", async () => {
    mocks.ssoMode.mockReturnValue(true);
    mocks.database.teamMember.findFirst.mockResolvedValue(null);

    await expect(teams.canAccessTeam("team-1", "removed-user", false)).resolves.toBe(false);

    mocks.ssoMode.mockReturnValue(false);
  });

  it("revokes access immediately when a Cloud Team is locked", async () => {
    mocks.ssoMode.mockReturnValue(true);
    mocks.database.teamMember.findFirst.mockResolvedValue({ teamId: "locked-team", userId: "user-1", status: "active" });
    mocks.database.team.findUnique.mockResolvedValue({ id: "locked-team", type: "team", status: "locked", members: [] });

    await expect(teams.canAccessTeam("locked-team", "user-1", false)).resolves.toBe(false);

    mocks.ssoMode.mockReturnValue(false);
  });

  it("rejects local Team mutations in Cloud SSO mode", async () => {
    mocks.ssoMode.mockReturnValue(true);

    await expect(teams.createTeam({ name: "Shadow Team", userId: "user-1", isSuperAdmin: true }))
      .rejects.toMatchObject({ code: "CLOUD_TEAM_MANAGED_EXTERNALLY" });

    mocks.ssoMode.mockReturnValue(false);
  });

  it("refreshes the entitlement before creating a Team", async () => {
    mocks.database.team.findFirst.mockResolvedValue(null);
    mocks.database.team.count.mockResolvedValue(1);
    mocks.database.teamMember.findMany.mockResolvedValue([{ userId: "user-1" }]);
    mocks.license.check.mockResolvedValue({ entitlement: { maxTeams: 1, maxMembers: 10 } });
    mocks.license.verifyStored.mockReturnValue({ entitlement: { maxTeams: 1, maxMembers: 10 } });

    await expect(teams.createTeam({ name: "Downgraded Team", userId: "admin", isSuperAdmin: true }))
      .rejects.toMatchObject({ code: "TEAM_LIMIT_REACHED" });
    expect(mocks.license.check).toHaveBeenCalledWith({ teamCount: 1, memberCount: 1 });
    expect(mocks.database.teamMember.findMany).toHaveBeenCalledWith({
      where: { status: "active", team: { type: { not: "personal" }, status: "active" } },
      select: { userId: true },
      distinct: ["userId"],
    });
    expect(mocks.database.team.create).not.toHaveBeenCalled();
  });

  it("blocks adding a member when the freshly checked limit is reached", async () => {
    mocks.provisionedTeam = true;
    mocks.database.team.findUnique.mockResolvedValue({ id: "team-1", type: "team", status: "active", members: [] });
    mocks.database.team.count.mockResolvedValue(1);
    mocks.database.teamMember.findMany.mockResolvedValue([{ userId: "user-1" }]);
    mocks.database.teamMember.findFirst.mockReset().mockResolvedValue(null);
    mocks.database.user.findUnique.mockResolvedValue({ id: "user-2", email: "user-2@example.com", isSuperAdmin: false });
    mocks.license.check.mockResolvedValue({ entitlement: { maxTeams: 10, maxMembers: 1 } });
    mocks.license.verifyStored.mockReturnValue({ entitlement: { maxTeams: 10, maxMembers: 1 } });

    await expect(teams.addMember("team-1", "user-2@example.com", "admin", true))
      .rejects.toMatchObject({ code: "MEMBER_LIMIT_REACHED" });
    expect(mocks.license.check).toHaveBeenCalledWith({ teamCount: 1, memberCount: 1 });
    expect(mocks.database.teamMember.upsert).not.toHaveBeenCalled();
    mocks.provisionedTeam = false;
  });

  it("uses the local signed lease during a temporary check outage", async () => {
    mocks.license.getStored.mockReturnValue({ lastCheckedAt: new Date(Date.now() - 900_001).toISOString() });
    mocks.license.check.mockRejectedValue(new mocks.license.LicenseClientError("SERVICE_UNAVAILABLE", 503));

    await expect(teams.requireActiveInstanceLicense()).resolves.toMatchObject({ maxTeams: 10, maxMembers: 10 });
    expect(mocks.license.verifyStored).toHaveBeenCalledWith({ allowGrace: true });

    mocks.license.check.mockResolvedValue({ entitlement: { maxTeams: 10, maxMembers: 10 } });
    mocks.license.verifyStored.mockReturnValue({ entitlement: { maxTeams: 10, maxMembers: 10 } });
    mocks.license.getStored.mockReturnValue({ lastCheckedAt: new Date().toISOString() });
  });

  it("allows an active member to join another Team with a different role without using another seat", async () => {
    mocks.ssoMode.mockReturnValue(false);
    mocks.provisionedTeam = true;
    mocks.database.team.findUnique.mockResolvedValue({ id: "team-2", type: "team", status: "active", members: [] });
    mocks.database.team.count.mockResolvedValue(2);
    mocks.database.teamMember.findMany.mockResolvedValue([{ userId: "user-1" }]);
    mocks.database.teamMember.findFirst.mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ teamId: "team-1", userId: "user-1", status: "active", role: "manager" });
    mocks.database.teamMember.upsert.mockReset().mockResolvedValue({});
    mocks.database.user.findUnique.mockResolvedValue({ id: "user-1", email: "user@example.com", isSuperAdmin: false });
    mocks.license.check.mockResolvedValue({ entitlement: { maxTeams: 10, maxMembers: 1 } });
    mocks.license.verifyStored.mockReturnValue({ entitlement: { maxTeams: 10, maxMembers: 1 } });

    await teams.addMember("team-2", "user@example.com", "admin", true, { role: "staff" });

    expect(mocks.database.teamMember.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { teamId_userId: { teamId: "team-2", userId: "user-1" } },
      create: expect.objectContaining({ role: "staff" }),
      update: expect.objectContaining({ role: "staff" }),
    }));
    expect(mocks.database.teamMember.findFirst).toHaveBeenCalledTimes(2);
    // NOT-001.9: the member and the Team's Managers hear about it after the transaction.
    expect(mocks.notify).toHaveBeenCalledWith({ type: "team.member_added", teamId: "team-2", userId: "user-1", actorId: "admin" });
    mocks.provisionedTeam = false;
  });

  it("blocks every Team management operation for a manually inserted Team", async () => {
    mocks.database.team.findUnique.mockResolvedValue({ id: "manual-team", type: "team", status: "active", members: [] });

    await expect(teams.getTeam("manual-team", "admin", true)).rejects.toMatchObject({ code: "TEAM_INTEGRITY_UNAVAILABLE" });
    await expect(teams.updateTeam("manual-team", "Renamed", "admin", true)).rejects.toMatchObject({ code: "TEAM_INTEGRITY_UNAVAILABLE" });
    await expect(teams.updateMemberRole("manual-team", "member", "manager", "admin", true)).rejects.toMatchObject({ code: "TEAM_INTEGRITY_UNAVAILABLE" });
    await expect(teams.removeMember("manual-team", "member", "admin", true)).rejects.toMatchObject({ code: "TEAM_INTEGRITY_UNAVAILABLE" });

    expect(mocks.database.team.update).not.toHaveBeenCalled();
    expect(mocks.database.teamMember.update).not.toHaveBeenCalled();
  });

  it("keeps login available through a valid Team when another membership fails integrity", async () => {
    mocks.provisionedTeam = true;
    mocks.provisionedMembership.mockImplementation((member: { teamId: string }) => member.teamId === "valid-team");
    mocks.database.teamMember.findMany.mockReset()
      .mockResolvedValueOnce([
        { teamId: "invalid-team", userId: "user-1", status: "active" },
        { teamId: "valid-team", userId: "user-1", status: "active" },
      ])
      .mockResolvedValueOnce([{ userId: "user-1" }]);
    mocks.database.teamMember.findFirst.mockReset()
      .mockResolvedValueOnce({ teamId: "invalid-team", userId: "user-1", status: "active" })
      .mockResolvedValueOnce({ teamId: "valid-team", userId: "user-1", status: "active" });
    mocks.database.team.findUnique.mockReset()
      .mockResolvedValueOnce({ id: "invalid-team", type: "team", status: "active", members: [{ teamId: "invalid-team", status: "active" }] })
      .mockResolvedValueOnce({ id: "valid-team", type: "team", status: "active", members: [{ teamId: "valid-team", status: "active" }] });
    mocks.database.team.count.mockResolvedValue(2);

    await expect(teams.canUserLogin("user-1")).resolves.toEqual({ allowed: true, teamId: "valid-team" });

    mocks.provisionedTeam = false;
    mocks.provisionedMembership.mockReset().mockReturnValue(false);
  });

  it("quarantines an invalid Team without changing its signature and audits atomically", async () => {
    const team = { id: "team-1", type: "team", status: "active", createdAt: new Date("2026-01-01T00:00:00Z"), cloudEntitlement: null, provisioningSignature: "invalid" };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ locked: 1 }]),
      team: { findUnique: vi.fn().mockResolvedValue(team), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      teamAuditEvent: { create: vi.fn().mockResolvedValue({}) },
    };
    mocks.database.$transaction.mockReset().mockImplementation(async (operation: (client: typeof tx) => unknown) => operation(tx));
    mocks.provisionedTeam = false;

    await expect(teams.quarantineTeam("team-1", "admin-1", true)).resolves.toBe(true);

    expect(tx.team.updateMany).toHaveBeenCalledWith({
      where: { id: team.id, status: team.status, createdAt: team.createdAt, cloudEntitlement: team.cloudEntitlement, provisioningSignature: team.provisioningSignature },
      data: { status: "quarantined" },
    });
    expect(tx.teamAuditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorId: "admin-1", action: "integrity_quarantine", targetType: "team", targetId: "team-1", metadata: JSON.stringify({ reason: "invalid_provisioning_signature" }) }) });
  });

  it("quarantines only an invalid active membership and keeps its signature", async () => {
    const member = { id: "membership-1", teamId: "team-1", userId: "user-1", role: "staff", status: "active", joinedAt: new Date("2026-01-01T00:00:00Z"), provisioningSignature: "invalid" };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ locked: 1 }]),
      team: { findUnique: vi.fn().mockResolvedValue({ id: "team-1", type: "team", status: "active" }) },
      teamMember: { findFirst: vi.fn().mockResolvedValue(member), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      teamAuditEvent: { create: vi.fn().mockResolvedValue({}) },
    };
    mocks.database.$transaction.mockReset().mockImplementation(async (operation: (client: typeof tx) => unknown) => operation(tx));
    mocks.provisionedTeam = true;
    mocks.provisionedMembership.mockReturnValue(false);

    await expect(teams.quarantineMember("team-1", "user-1", "admin-1", true)).resolves.toBe(true);
    expect(mocks.notify).toHaveBeenCalledWith({ type: "team.member_removed", teamId: "team-1", userId: "user-1", actorId: "admin-1" });

    expect(tx.teamMember.updateMany).toHaveBeenCalledWith({
      where: { id: member.id, teamId: member.teamId, userId: member.userId, role: member.role, status: member.status, joinedAt: member.joinedAt, provisioningSignature: member.provisioningSignature },
      data: { status: "quarantined" },
    });
    expect(tx.teamAuditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorId: "admin-1", action: "integrity_quarantine", targetType: "team_member", targetId: member.id }) });
    mocks.provisionedTeam = false;
    mocks.provisionedMembership.mockReset().mockReturnValue(false);
  });

  it("does not quarantine records with valid signatures", async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue([{ locked: 1 }]), team: { findUnique: vi.fn().mockResolvedValue({ id: "team-1", type: "team", status: "active" }) } };
    mocks.database.$transaction.mockReset().mockImplementation(async (operation: (client: typeof tx) => unknown) => operation(tx));
    mocks.provisionedTeam = true;

    await expect(teams.quarantineTeam("team-1", "admin-1", true)).rejects.toMatchObject({ code: "INTEGRITY_QUARANTINE_NOT_APPLICABLE" });

    mocks.provisionedTeam = false;
  });

  it("does not reactivate a quarantined membership through the add-member flow", async () => {
    mocks.provisionedTeam = true;
    mocks.database.team.findUnique.mockReset().mockResolvedValue({ id: "team-1", type: "team", status: "active", members: [] });
    mocks.database.teamMember.findFirst.mockReset().mockResolvedValue({ id: "membership-1", teamId: "team-1", userId: "user-1", status: "quarantined" });
    mocks.database.teamMember.upsert.mockReset();
    mocks.database.team.count.mockReset().mockResolvedValue(1);
    mocks.database.teamMember.findMany.mockReset().mockResolvedValue([{ userId: "user-1" }]);
    mocks.database.user.findUnique.mockReset().mockResolvedValue({ id: "user-1", email: "user@example.com", isSuperAdmin: false });
    mocks.license.check.mockReset().mockResolvedValue({ entitlement: { maxTeams: 10, maxMembers: 10 } });
    mocks.license.verifyStored.mockReturnValue({ entitlement: { maxTeams: 10, maxMembers: 10 } });

    await expect(teams.addMember("team-1", "user@example.com", "admin", true)).rejects.toMatchObject({ code: "MEMBER_QUARANTINED" });

    expect(mocks.database.teamMember.upsert).not.toHaveBeenCalled();
    mocks.provisionedTeam = false;
  });
});

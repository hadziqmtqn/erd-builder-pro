import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isProvisionedMembership, isProvisionedTeam, membershipProvisioningSignature, teamProvisioningSignature } from "./team-provisioning.js";

const at = new Date("2026-01-01T00:00:00.000Z");
const team = { id: "team-1", status: "active", createdAt: at, cloudEntitlement: '{"revision":"a"}' };
const member = { id: "member-1", teamId: "team-1", userId: "user-1", role: "staff", status: "active", joinedAt: at };

let directory: string;
let identityFile: string;

function signedRecords() {
  return {
    team: { ...team, provisioningSignature: teamProvisioningSignature(team) },
    member: { ...member, provisioningSignature: membershipProvisioningSignature(member) },
  };
}
function accepted(records: ReturnType<typeof signedRecords>) {
  return { team: isProvisionedTeam(records.team), member: isProvisionedMembership(records.member) };
}
/** A deploy replaces the container, and the identity file goes with it. */
function replaceContainer() {
  rmSync(identityFile, { force: true });
}

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "erd-cloud-signing-"));
  identityFile = path.join(directory, "installation-identity.json");
  vi.stubEnv("ERDBPRO_INSTALLATION_IDENTITY_FILE", identityFile);
  vi.stubEnv("DATABASE_URL", "postgresql://localhost/erd");
  vi.stubEnv("ERD_INSTALL_MODE", "");
  vi.stubEnv("AUTH_MODE", "sso");
  vi.stubEnv("CLOUD_WEBHOOK_SECRET", "test-webhook-secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe("Team provisioning key in the official Cloud (BUG-170)", () => {
  it("keeps Teams and memberships valid after the container is replaced", () => {
    const records = signedRecords();
    replaceContainer();

    expect(accepted(records)).toEqual({ team: true, member: true });
    expect(existsSync(identityFile)).toBe(false);
  });

  it("still rejects records changed outside the control plane", () => {
    const records = signedRecords();

    expect(isProvisionedTeam({ ...records.team, cloudEntitlement: '{"revision":"b"}' })).toBe(false);
    expect(isProvisionedMembership({ ...records.member, role: "manager" })).toBe(false);
  });

  it("accepts records signed with the identity file while that file exists", () => {
    vi.stubEnv("CLOUD_WEBHOOK_SECRET", "");
    const records = signedRecords();
    vi.stubEnv("CLOUD_WEBHOOK_SECRET", "test-webhook-secret");

    expect(accepted(records)).toEqual({ team: true, member: true });
    replaceContainer();
    expect(accepted(records)).toEqual({ team: false, member: false });
  });

  it("does not accept records signed with another secret", () => {
    const records = signedRecords();
    vi.stubEnv("CLOUD_WEBHOOK_SECRET", "another-webhook-secret");

    expect(accepted(records)).toEqual({ team: false, member: false });
  });

  it("keeps the identity file as the key of a Self-host server", () => {
    vi.stubEnv("AUTH_MODE", "");
    const records = signedRecords();

    expect(existsSync(identityFile)).toBe(true);
    expect(accepted(records)).toEqual({ team: true, member: true });
    replaceContainer();
    expect(accepted(records)).toEqual({ team: false, member: false });
  });
});

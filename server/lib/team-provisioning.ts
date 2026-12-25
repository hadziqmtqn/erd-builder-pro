import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

import { getCloudWebhookSecret, isSsoAuthMode } from "./config.js";
import { getInstallationIdentity, readInstallationIdentity } from "./installation-identity.js";
import { logger } from "./logger.js";

type TeamRecord = { id: string; status: string; createdAt: Date; cloudEntitlement?: string | null };
type MembershipRecord = { id: string; teamId: string; userId: string; role?: string; status: string; joinedAt: Date };

let warnedAboutMissingSecret = false;

/**
 * The official Cloud replaces its container on every deploy and has no persistent disk, so a key
 * kept in a file would be new each time and hide every Team (BUG-170). Its key comes from the
 * control-plane secret instead, under its own label so it can never sign a webhook.
 */
function cloudSigningKey(): Buffer | null {
  if (!isSsoAuthMode()) return null;
  const secret = getCloudWebhookSecret();
  if (secret) return Buffer.from(hkdfSync("sha256", secret, "", "erdbpro/team-provisioning/v1", 32));
  if (!warnedAboutMissingSecret) {
    warnedAboutMissingSecret = true;
    logger.warn("CLOUD_WEBHOOK_SECRET is not set: Teams are signed with the installation identity file and disappear when that file is lost");
  }
  return null;
}

function hmac(key: Buffer | string, value: string): string {
  return createHmac("sha256", key).update(value).digest("base64url");
}

function sign(value: string): string {
  return hmac(cloudSigningKey() ?? getInstallationIdentity().privateKey, value);
}

function isSigned(signature: string | null | undefined, value: string): boolean {
  if (matches(signature, sign(value))) return true;
  // Cloud records signed before BUG-170 stay valid while their identity file exists; the next sync signs them again.
  const identity = cloudSigningKey() ? readInstallationIdentity() : null;
  return identity ? matches(signature, hmac(identity.privateKey, value)) : false;
}

function matches(actual: string | null | undefined, expected: string): boolean {
  if (!actual || actual.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

function teamPayload(team: TeamRecord): string {
  return ["team", team.id, team.status, team.createdAt.toISOString(), team.cloudEntitlement || ""].join("|");
}

function membershipPayload(member: MembershipRecord): string {
  return ["member", member.id, member.teamId, member.userId, member.role || "member", member.status, member.joinedAt.toISOString()].join("|");
}

export function teamProvisioningSignature(team: TeamRecord): string {
  return sign(teamPayload(team));
}

export function membershipProvisioningSignature(member: MembershipRecord): string {
  return sign(membershipPayload(member));
}

export function isProvisionedTeam(team: TeamRecord & { provisioningSignature?: string | null }): boolean {
  return isSigned(team.provisioningSignature, teamPayload(team))
    || (!team.cloudEntitlement && isSigned(team.provisioningSignature, ["team", team.id, team.status, team.createdAt.toISOString()].join("|")));
}

export function isProvisionedMembership(member: MembershipRecord & { provisioningSignature?: string | null }): boolean {
  return isSigned(member.provisioningSignature, membershipPayload(member));
}

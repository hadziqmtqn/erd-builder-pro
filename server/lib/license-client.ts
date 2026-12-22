import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { createPublicKey, randomUUID, verify as verifySignature } from "node:crypto";

import { isLocalPostgres } from "./config.js";
import { ensureInstallationIdentity } from "./installation-identity.js";

const PROTOCOL_VERSION = 1;
const PRODUCT_TYPE = "self_host";
const CLIENT_TYPE = "web";
const AUDIENCES = new Set(["erd-self-host", "erd-self-host-instance-license"]);
// Official production verification keys by key ID. The matching private keys
// stay in the SaaS signing environment and must never be shipped to clients.
// Rotation (SH-006): release a runtime that trusts the new key, switch the SaaS to it,
// then remove the old key in a later release.
export const OFFICIAL_LICENSE_PUBLIC_KEYS: ReadonlyMap<string, string> = new Map([
  ["production-1", `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEABi1Uek1UFOesLWNtuyL8T7+nZzbWIoBhNeRaQ/6w4Wk=
-----END PUBLIC KEY-----`],
  ["production-2", `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAuvRdC2ZxJz/TNSK+treijhYVlRbOsYqSc6o80waVs6Y=
-----END PUBLIC KEY-----`],
]);
// Official license service and issuers, used when ERDBPRO_LICENSE_API_URL or
// ERDBPRO_LICENSE_ISSUER is unset (SH-008), so Docker installs need no license env.
// The license host must answer the API itself: requests do not follow redirects.
const OFFICIAL_LICENSE_API_URL = "https://license.erdbuilderpro.com";
const OFFICIAL_LICENSE_ISSUERS = ["https://erdbuilderpro.com", "https://www.erdbuilderpro.com"];
// Staging SaaS key and issuer, trusted only with ERDBPRO_LICENSE_ENVIRONMENT=staging (SH-006).
const STAGING_LICENSE_PUBLIC_KEYS: ReadonlyMap<string, string> = new Map([
  ["staging-1", `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEASKKS9QqEXJAdzBq0ldITlFMzBX2j4TNFXryQsx2GvoA=
-----END PUBLIC KEY-----`],
]);
const STAGING_LICENSE_ISSUERS = ["https://staging-saas.erdbuilderpro.com"];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID_CANONICAL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CAPABILITY_KEY = /^[a-z][a-z0-9_]*$/;
const OFFLINE_GRACE_SECONDS = 72 * 60 * 60;

export type SelfHostCapacityReport = {
  kind: "daily" | "capacity_change";
};

export type LicenseCapabilities = Readonly<Record<string, boolean>>;

export function normalizeLicenseCapabilities(value: unknown): LicenseCapabilities {
  const capabilities: Record<string, boolean> = {};
  const add = (key: unknown, enabled: unknown) => {
    if (typeof key === "string" && CAPABILITY_KEY.test(key) && enabled === true) {
      capabilities[key] = true;
    }
  };

  if (Array.isArray(value)) {
    for (const feature of value) add(feature, true);
  } else if (value && typeof value === "object") {
    for (const [key, enabled] of Object.entries(value as Record<string, unknown>)) add(key, enabled);
  }

  return capabilities;
}

export type VerifiedEntitlement = {
  licenseId: string;
  installationId: string;
  bindingGeneration: number;
  planCode: string;
  organizationType: "personal" | "team";
  maxMembers: number | null;
  maxTeams: number | null;
  issuedAt: number;
  expiresAt: number;
  features: LicenseCapabilities;
};

export function hasEntitlementCapability(
  entitlement: Pick<VerifiedEntitlement, "features">,
  capability: string,
): boolean {
  return CAPABILITY_KEY.test(capability) && entitlement.features[capability] === true;
}

export type StoredLicense = {
  teamId: string;
  installationId: string;
  clientToken: string;
  signedEntitlement: string;
  licenseId: string;
  bindingGeneration: number;
  codeLastFour: string | null;
  lastCheckedAt: string;
};

export type StoredInstanceLicense = Omit<StoredLicense, "teamId">;

type LicenseStateFile = {
  version: 2;
  installationId: string;
  licenses: Record<string, StoredLicense>;
  instanceLicense?: StoredInstanceLicense;
};

export class LicenseClientError extends Error {
  constructor(
    public readonly code: string,
    public readonly status = 503,
  ) {
    super(code);
    this.name = "LicenseClientError";
  }
}

function statePath(): string {
  const configured = process.env.ERDBPRO_LICENSE_STATE_FILE?.trim();
  return path.resolve(configured || path.join(process.cwd(), ".erdbpro", "license-state.json"));
}

function writeState(state: LicenseStateFile): void {
  const destination = statePath();
  mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  const temporary = `${destination}.${randomUUID()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  chmodSync(temporary, 0o600);
  renameSync(temporary, destination);
  chmodSync(destination, 0o600);
}

function readState(): LicenseStateFile {
  const destination = statePath();
  try {
    const parsed = JSON.parse(readFileSync(destination, "utf8")) as {
      version?: unknown;
      installationId?: unknown;
      licenses?: unknown;
      instanceLicense?: unknown;
    };
    if ((parsed.version !== 1 && parsed.version !== 2) || typeof parsed.installationId !== "string" || !UUID_V4.test(parsed.installationId) || !parsed.licenses) {
      throw new LicenseClientError("LICENSE_STATE_INVALID", 500);
    }
    const identity = ensureInstallationIdentity(parsed.installationId);
    if (identity.installationId !== parsed.installationId) {
      throw new LicenseClientError("LICENSE_STATE_INVALID", 500);
    }
    return {
      version: 2,
      installationId: parsed.installationId,
      licenses: parsed.licenses as Record<string, StoredLicense>,
      ...(parsed.version === 2 && parsed.instanceLicense ? { instanceLicense: parsed.instanceLicense as StoredInstanceLicense } : {}),
    };
  } catch (error) {
    if (error instanceof LicenseClientError) throw error;
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
      throw new LicenseClientError("LICENSE_STATE_INVALID", 500);
    }
    let installationId: string;
    try {
      installationId = ensureInstallationIdentity().installationId;
    } catch {
      throw new LicenseClientError("LICENSE_STATE_INVALID", 500);
    }
    const state: LicenseStateFile = { version: 2, installationId, licenses: {} };
    writeState(state);
    return state;
  }
}

export function getInstallationId(): string {
  return readState().installationId;
}

export function getStoredLicense(teamId: string): StoredLicense | null {
  return readState().licenses[teamId] || null;
}

export function storeLicense(license: StoredLicense): void {
  const state = readState();
  state.licenses[license.teamId] = license;
  writeState(state);
}

export function removeStoredLicense(teamId: string): void {
  const state = readState();
  delete state.licenses[teamId];
  writeState(state);
}

export function getStoredInstanceLicense(): StoredInstanceLicense | null {
  return readState().instanceLicense || null;
}

export function storeInstanceLicense(license: StoredInstanceLicense): void {
  const state = readState();
  state.instanceLicense = license;
  writeState(state);
}

export function removeStoredInstanceLicense(): void {
  const state = readState();
  delete state.instanceLicense;
  writeState(state);
}

function configuredApiUrl(): URL {
  const raw = process.env.ERDBPRO_LICENSE_API_URL?.trim() || OFFICIAL_LICENSE_API_URL;

  try {
    const url = new URL(raw);
    if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
      throw new LicenseClientError("LICENSE_API_MUST_USE_HTTPS", 503);
    }
    return url;
  } catch (error) {
    if (error instanceof LicenseClientError) throw error;
    throw new LicenseClientError("LICENSE_API_URL_INVALID", 503);
  }
}

function endpointUrl(action: "activate" | "check"): URL {
  const base = configuredApiUrl();
  return new URL(`/api/v1/license-client/${PRODUCT_TYPE}/${action}`, base.origin);
}

async function requestLicenseApi(
  action: "activate" | "check",
  body: Record<string, unknown>,
  clientToken?: string,
): Promise<Record<string, any>> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-License-Protocol-Version": String(PROTOCOL_VERSION),
    "X-Request-Id": randomUUID(),
  };
  if (clientToken) headers.Authorization = `Bearer ${clientToken}`;
  if (action === "activate") headers["Idempotency-Key"] = randomUUID();

  // Resolve the URL first so a misconfigured API URL keeps its own error code.
  const url = endpointUrl(action);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      redirect: "manual",
      headers,
      body: JSON.stringify(body),
    });
  } catch {
    throw new LicenseClientError("LICENSE_SERVICE_UNAVAILABLE", 503);
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = typeof payload?.error?.code === "string"
      ? payload.error.code
      : typeof payload?.code === "string" ? payload.code : "LICENSE_REQUEST_REJECTED";
    throw new LicenseClientError(code, response.status);
  }
  if (!payload || typeof payload !== "object") {
    throw new LicenseClientError("LICENSE_RESPONSE_INVALID", 502);
  }
  return payload as Record<string, any>;
}

function basePayload(data: {
  installationId: string;
  teamId: string;
  teamName: string;
  memberCount: number;
}) {
  return {
    protocol_version: PROTOCOL_VERSION,
    product_type: PRODUCT_TYPE,
    client_type: CLIENT_TYPE,
    installation_id: data.installationId,
    app_version: (process.env.APP_VERSION || "unknown").slice(0, 100),
    platform: process.platform.slice(0, 100),
    device_name: (process.env.ERDBPRO_DEPLOYMENT_NAME || "Self-host deployment").slice(0, 100),
    deployment: {
      name: data.teamName,
      local_team_id: data.teamId,
    },
    usage: { member_count: data.memberCount },
  };
}

export function buildSelfHostActivationPayload(data: {
  installationId: string;
  teamId: string;
  teamName: string;
  licenseKey: string;
  activationGrant?: string;
  memberCount: number;
}) {
  return {
    ...basePayload(data),
    license_key: data.licenseKey,
    ...(data.activationGrant ? { activation_grant: data.activationGrant } : {}),
  };
}

function decodeBase64Url(value: string): Buffer {
  try {
    return Buffer.from(value, "base64url");
  } catch {
    throw new LicenseClientError("LICENSE_SIGNATURE_INVALID", 502);
  }
}

function claimAudience(value: unknown): boolean {
  return typeof value === "string"
    ? AUDIENCES.has(value)
    : Array.isArray(value) && value.some((audience) => typeof audience === "string" && AUDIENCES.has(audience));
}

type LicenseTrust = { publicKeys: ReadonlyMap<string, string>; issuers: string[]; environment: "production" | "staging" | null };

/**
 * Which SaaS may sign this install's entitlements (SH-006). Keys and issuers are bundled, never read from .env,
 * so a changed .env cannot trust a self-made key; only tests inject an ephemeral key.
 */
function licenseTrust(): LicenseTrust {
  if (process.env.ERDBPRO_LICENSE_ENVIRONMENT?.trim() === "staging") {
    return { publicKeys: STAGING_LICENSE_PUBLIC_KEYS, issuers: STAGING_LICENSE_ISSUERS, environment: "staging" };
  }
  if (process.env.NODE_ENV !== "test") {
    return { publicKeys: OFFICIAL_LICENSE_PUBLIC_KEYS, issuers: OFFICIAL_LICENSE_ISSUERS, environment: "production" };
  }
  const issuer = process.env.ERDBPRO_LICENSE_ISSUER?.trim();
  const testPublicKey = process.env.ERDBPRO_LICENSE_PUBLIC_KEY?.trim().replace(/\\n/g, "\n");
  const testKeyId = process.env.ERDBPRO_LICENSE_PUBLIC_KEY_ID?.trim();
  return {
    publicKeys: testPublicKey && testKeyId ? new Map([[testKeyId, testPublicKey]]) : OFFICIAL_LICENSE_PUBLIC_KEYS,
    issuers: issuer ? [issuer] : OFFICIAL_LICENSE_ISSUERS,
    environment: null,
  };
}

export function verifySignedEntitlement(
  signedEntitlement: string,
  expectedInstallationId: string,
  previousGeneration?: number,
  options: { allowExpired?: boolean; now?: number } = {},
): VerifiedEntitlement {
  const parts = signedEntitlement.split(".");
  if (parts.length !== 3) throw new LicenseClientError("LICENSE_SIGNATURE_INVALID", 502);

  let header: any;
  let claims: any;
  try {
    header = JSON.parse(decodeBase64Url(parts[0]).toString("utf8"));
    claims = JSON.parse(decodeBase64Url(parts[1]).toString("utf8"));
  } catch {
    throw new LicenseClientError("LICENSE_SIGNATURE_INVALID", 502);
  }

  const { publicKeys, issuers, environment } = licenseTrust();
  const publicKey = publicKeys.get(header?.kid);
  if (header?.alg !== "EdDSA" || !publicKey) {
    throw new LicenseClientError("LICENSE_SIGNATURE_INVALID", 502);
  }

  try {
    const valid = verifySignature(
      null,
      Buffer.from(`${parts[0]}.${parts[1]}`),
      createPublicKey(publicKey),
      decodeBase64Url(parts[2]),
    );
    if (!valid) throw new Error("invalid signature");
  } catch {
    throw new LicenseClientError("LICENSE_SIGNATURE_INVALID", 502);
  }

  const now = options.now ?? Math.floor(Date.now() / 1000);
  const limits = claims?.limits;
  const maxMembers = limits?.max_members;
  const maxTeams = limits?.max_teams;
  if (
    !issuers.includes(claims?.iss) ||
    // A staging install refuses production entitlements and an official install anything else (SH-006).
    (environment !== null && claims?.env !== environment) ||
    !claimAudience(claims?.aud) ||
    claims?.product_type !== PRODUCT_TYPE ||
    claims?.client_type !== CLIENT_TYPE ||
    claims?.installation_id !== expectedInstallationId ||
    typeof claims?.sub !== "string" ||
    !UUID_CANONICAL.test(claims.sub) ||
    typeof claims?.jti !== "string" ||
    claims.jti.length < 1 ||
    claims.jti.length > 128 ||
    !Number.isInteger(claims?.iat) ||
    claims.iat > now + 300 ||
    !Number.isInteger(claims?.exp)
  ) {
    throw new LicenseClientError("LICENSE_ENTITLEMENT_INVALID", 502);
  }
  if (claims.exp <= now && !options.allowExpired) throw new LicenseClientError("LICENSE_EXPIRED", 403);
  if (!Number.isInteger(claims?.binding_generation) || claims.binding_generation < 1) {
    throw new LicenseClientError("LICENSE_ENTITLEMENT_INVALID", 502);
  }
  if (previousGeneration !== undefined && claims.binding_generation < previousGeneration) {
    throw new LicenseClientError("BINDING_GENERATION_MISMATCH", 409);
  }
  const personalCapacity = claims?.organization_type === "personal" && maxTeams === 0 && maxMembers === 0;
  const teamCapacity = claims?.organization_type === "team" && Number.isInteger(maxMembers) && maxMembers >= 1
    && (maxTeams === undefined || (Number.isInteger(maxTeams) && maxTeams >= 1));
  if (!personalCapacity && !teamCapacity) {
    throw new LicenseClientError("LICENSE_ENTITLEMENT_INVALID", 502);
  }

  return {
    licenseId: claims.sub,
    installationId: claims.installation_id,
    bindingGeneration: claims.binding_generation,
    planCode: typeof claims.plan_code === "string" ? claims.plan_code : "unknown",
    organizationType: claims.organization_type,
    maxMembers: maxMembers ?? null,
    maxTeams: maxTeams ?? null,
    issuedAt: claims.iat,
    expiresAt: claims.exp,
    features: normalizeLicenseCapabilities(claims.features),
  };
}

function instancePayload(data: {
  installationId: string;
  teamCount: number;
  memberCount: number;
  capacityReport?: SelfHostCapacityReport;
}) {
  return {
    protocol_version: PROTOCOL_VERSION,
    product_type: PRODUCT_TYPE,
    client_type: CLIENT_TYPE,
    installation_id: data.installationId,
    app_version: (process.env.APP_VERSION || "unknown").slice(0, 100),
    platform: process.platform.slice(0, 100),
    device_name: (process.env.ERDBPRO_DEPLOYMENT_NAME || "Self-host deployment").slice(0, 100),
    ...(data.capacityReport ? { usage_report: data.capacityReport } : {}),
    usage: { team_count: data.teamCount, member_count: data.memberCount },
  };
}

export async function activateSelfHostInstanceLicense(data: {
  licenseKey: string;
  activationGrant?: string;
  teamCount: number;
  memberCount: number;
}) {
  if (!isLocalPostgres()) throw new LicenseClientError("SELF_HOST_ONLY", 403);
  const installationId = getInstallationId();
  const response = await requestLicenseApi("activate", {
    ...instancePayload({ ...data, installationId }),
    license_key: data.licenseKey,
    ...(data.activationGrant ? { activation_grant: data.activationGrant } : {}),
  });
  const clientToken = typeof response.client_token === "string" ? response.client_token : "";
  const signedEntitlement = typeof response.signed_entitlement === "string" ? response.signed_entitlement : "";
  if (!clientToken || !signedEntitlement) throw new LicenseClientError("LICENSE_RESPONSE_INVALID", 502);

  const entitlement = verifySignedEntitlement(signedEntitlement, installationId);
  const state: StoredInstanceLicense = {
    installationId,
    clientToken,
    signedEntitlement,
    licenseId: entitlement.licenseId,
    bindingGeneration: entitlement.bindingGeneration,
    codeLastFour: typeof response.license?.code_last_four === "string" ? response.license.code_last_four.slice(-4) : null,
    lastCheckedAt: new Date().toISOString(),
  };
  storeInstanceLicense(state);
  return { entitlement, state };
}

export async function checkSelfHostInstanceLicense(data: { teamCount: number; memberCount: number }, capacityReport?: SelfHostCapacityReport) {
  if (!isLocalPostgres()) throw new LicenseClientError("SELF_HOST_ONLY", 403);
  const stored = getStoredInstanceLicense();
  if (!stored) throw new LicenseClientError("LICENSE_NOT_ACTIVATED", 409);
  const installationId = getInstallationId();
  const response = await requestLicenseApi(
    "check",
    instancePayload({ ...data, installationId, ...(capacityReport ? { capacityReport } : {}) }),
    stored.clientToken,
  );
  const signedEntitlement = typeof response.signed_entitlement === "string" ? response.signed_entitlement : "";
  if (!signedEntitlement) throw new LicenseClientError("LICENSE_RESPONSE_INVALID", 502);
  const entitlement = verifySignedEntitlement(signedEntitlement, installationId, stored.bindingGeneration);
  if (entitlement.licenseId !== stored.licenseId || entitlement.bindingGeneration !== stored.bindingGeneration) throw new LicenseClientError("LICENSE_BINDING_MISMATCH", 403);
  const state: StoredInstanceLicense = {
    ...stored,
    installationId,
    signedEntitlement,
    licenseId: entitlement.licenseId,
    bindingGeneration: entitlement.bindingGeneration,
    lastCheckedAt: new Date().toISOString(),
  };
  storeInstanceLicense(state);
  const report = response.capacity_report;
  return {
    entitlement,
    state,
    capacityReport: capacityReport && report?.accepted === true && report?.kind === capacityReport.kind
      ? { accepted: true, exceeded: report.exceeded === true }
      : capacityReport ? { accepted: false, exceeded: false } : undefined,
  };
}

/**
 * What an admin can still be shown about a stored instance license that no
 * longer grants access, so an expired license does not read as never activated.
 * The plan comes from the signed lease even after it expires; a lease that
 * fails verification still names its code.
 */
export function describeStoredInstanceLicense(): { planCode: string | null; codeLastFour: string | null; lastCheckedAt: string } | null {
  const state = getStoredInstanceLicense();
  if (!state) return null;
  let planCode: string | null = null;
  try {
    planCode = verifySignedEntitlement(state.signedEntitlement, getInstallationId(), state.bindingGeneration, { allowExpired: true }).planCode;
  } catch {
    planCode = null;
  }
  return { planCode, codeLastFour: state.codeLastFour ?? null, lastCheckedAt: state.lastCheckedAt };
}

export function verifyStoredInstanceLicense(options: { allowGrace?: boolean; now?: number } = {}): { state: StoredInstanceLicense; entitlement: VerifiedEntitlement } {
  const state = getStoredInstanceLicense();
  if (!state) throw new LicenseClientError("LICENSE_NOT_ACTIVATED", 409);
  const installationId = getInstallationId();
  if (state.installationId !== installationId) {
    throw new LicenseClientError("LICENSE_STATE_INVALID", 500);
  }
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const entitlement = verifySignedEntitlement(state.signedEntitlement, installationId, state.bindingGeneration, {
    allowExpired: options.allowGrace === true,
    now,
  });
  if (entitlement.expiresAt <= now && (!options.allowGrace || now > entitlement.issuedAt + OFFLINE_GRACE_SECONDS)) {
    throw new LicenseClientError("LICENSE_EXPIRED", 403);
  }
  return {
    state,
    entitlement,
  };
}

export async function activateSelfHostLicense(data: {
  teamId: string;
  teamName: string;
  licenseKey: string;
  activationGrant?: string;
  memberCount: number;
}) {
  if (!isLocalPostgres()) throw new LicenseClientError("SELF_HOST_ONLY", 403);
  const installationId = getInstallationId();
  const response = await requestLicenseApi(
    "activate",
    buildSelfHostActivationPayload({ ...data, installationId }),
  );
  const clientToken = typeof response.client_token === "string" ? response.client_token : "";
  const signedEntitlement = typeof response.signed_entitlement === "string" ? response.signed_entitlement : "";
  if (!clientToken || !signedEntitlement) throw new LicenseClientError("LICENSE_RESPONSE_INVALID", 502);

  const entitlement = verifySignedEntitlement(signedEntitlement, installationId);
  return {
    clientToken,
    signedEntitlement,
    entitlement,
    codeLastFour: typeof response.license?.code_last_four === "string" ? response.license.code_last_four.slice(-4) : null,
    state: {
      teamId: data.teamId,
      installationId,
      clientToken,
      signedEntitlement,
      licenseId: entitlement.licenseId,
      bindingGeneration: entitlement.bindingGeneration,
      codeLastFour: typeof response.license?.code_last_four === "string" ? response.license.code_last_four.slice(-4) : null,
      lastCheckedAt: new Date().toISOString(),
    } satisfies StoredLicense,
  };
}

export async function checkSelfHostLicense(data: {
  teamId: string;
  teamName: string;
  memberCount: number;
}) {
  if (!isLocalPostgres()) throw new LicenseClientError("SELF_HOST_ONLY", 403);
  const stored = getStoredLicense(data.teamId);
  if (!stored) throw new LicenseClientError("LICENSE_NOT_ACTIVATED", 409);
  const installationId = getInstallationId();
  const response = await requestLicenseApi(
    "check",
    basePayload({ ...data, installationId }),
    stored.clientToken,
  );
  const signedEntitlement = typeof response.signed_entitlement === "string" ? response.signed_entitlement : "";
  if (!signedEntitlement) throw new LicenseClientError("LICENSE_RESPONSE_INVALID", 502);
  const entitlement = verifySignedEntitlement(signedEntitlement, installationId, stored.bindingGeneration);
  const nextState: StoredLicense = {
    ...stored,
    installationId,
    signedEntitlement,
    licenseId: entitlement.licenseId,
    bindingGeneration: entitlement.bindingGeneration,
    lastCheckedAt: new Date().toISOString(),
  };
  storeLicense(nextState);
  return { entitlement, state: nextState };
}

export function verifyStoredLicense(teamId: string): { state: StoredLicense; entitlement: VerifiedEntitlement } {
  const state = getStoredLicense(teamId);
  if (!state) throw new LicenseClientError("LICENSE_NOT_ACTIVATED", 409);
  const installationId = getInstallationId();
  if (state.installationId !== installationId) {
    throw new LicenseClientError("LICENSE_STATE_INVALID", 500);
  }
  return {
    state,
    entitlement: verifySignedEntitlement(state.signedEntitlement, installationId, state.bindingGeneration),
  };
}

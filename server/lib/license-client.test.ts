import { createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  activateSelfHostInstanceLicense,
  checkSelfHostInstanceLicense,
  describeStoredInstanceLicense,
  getStoredInstanceLicense,
  activateSelfHostLicense,
  getInstallationId,
  getStoredLicense,
  hasEntitlementCapability,
  LicenseClientError,
  OFFICIAL_LICENSE_PUBLIC_KEYS,
  storeInstanceLicense,
  verifyStoredInstanceLicense,
  verifySignedEntitlement,
} from "./license-client";

const originalIssuer = process.env.ERDBPRO_LICENSE_ISSUER;
const originalPublicKey = process.env.ERDBPRO_LICENSE_PUBLIC_KEY;
const originalKeyId = process.env.ERDBPRO_LICENSE_PUBLIC_KEY_ID;
const originalNodeEnv = process.env.NODE_ENV;
const originalApiUrl = process.env.ERDBPRO_LICENSE_API_URL;
const originalStateFile = process.env.ERDBPRO_LICENSE_STATE_FILE;
const originalIdentityFile = process.env.ERDBPRO_INSTALLATION_IDENTITY_FILE;
let temporaryDirectory: string | null = null;

afterEach(() => {
  if (originalIssuer === undefined) delete process.env.ERDBPRO_LICENSE_ISSUER;
  else process.env.ERDBPRO_LICENSE_ISSUER = originalIssuer;
  if (originalPublicKey === undefined) delete process.env.ERDBPRO_LICENSE_PUBLIC_KEY;
  else process.env.ERDBPRO_LICENSE_PUBLIC_KEY = originalPublicKey;
  if (originalKeyId === undefined) delete process.env.ERDBPRO_LICENSE_PUBLIC_KEY_ID;
  else process.env.ERDBPRO_LICENSE_PUBLIC_KEY_ID = originalKeyId;
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  if (originalApiUrl === undefined) delete process.env.ERDBPRO_LICENSE_API_URL;
  else process.env.ERDBPRO_LICENSE_API_URL = originalApiUrl;
  if (originalStateFile === undefined) delete process.env.ERDBPRO_LICENSE_STATE_FILE;
  else process.env.ERDBPRO_LICENSE_STATE_FILE = originalStateFile;
  if (originalIdentityFile === undefined) delete process.env.ERDBPRO_INSTALLATION_IDENTITY_FILE;
  else process.env.ERDBPRO_INSTALLATION_IDENTITY_FILE = originalIdentityFile;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
  temporaryDirectory = null;
});

function useTemporaryDirectory() {
  temporaryDirectory = mkdtempSync(path.join(tmpdir(), "erdbpro-license-test-"));
  process.env.ERDBPRO_LICENSE_STATE_FILE = path.join(temporaryDirectory, "license-state.json");
  process.env.ERDBPRO_INSTALLATION_IDENTITY_FILE = path.join(temporaryDirectory, "installation-identity.json");
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function signedEntitlement(
  installationId: string,
  features: unknown = ["team_files"],
  audience = "erd-self-host",
  issuedAt = Math.floor(Date.now() / 1000),
  expiresAt = issuedAt + 3600,
  overrides: Record<string, unknown> = {},
  keyPair = generateKeyPairSync("ed25519"),
): string {
  const { privateKey, publicKey } = keyPair;
  process.env.ERDBPRO_LICENSE_ISSUER = "https://license.example.test";
  process.env.ERDBPRO_LICENSE_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" }).toString();
  process.env.ERDBPRO_LICENSE_PUBLIC_KEY_ID = "key-1";

  const header = { alg: "EdDSA", typ: "JWT", kid: "key-1" };
  const claims = {
    iss: "https://license.example.test",
    aud: audience,
    product_type: "self_host",
    client_type: "web",
    installation_id: installationId,
    sub: "01a070a2-beb5-705e-9227-9f4c66e98241",
    jti: "01a070a2-beb5-705e-9227-9f4c66e98241",
    iat: issuedAt,
    exp: expiresAt,
    binding_generation: 2,
    organization_type: "team",
    plan_code: "team-10",
    limits: { max_members: 10, max_teams: 2 },
    features,
    ...overrides,
  };
  const signingInput = `${encode(header)}.${encode(claims)}`;
  const signature = sign(null, Buffer.from(signingInput), privateKey).toString("base64url");
  return `${signingInput}.${signature}`;
}

describe("self-host license entitlement verification", () => {
  it("preserves the canonical SaaS error code", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/erd");
    useTemporaryDirectory();
    process.env.ERDBPRO_LICENSE_API_URL = "https://license.example.test";
    process.env.ERDBPRO_LICENSE_STATE_FILE = path.join(temporaryDirectory, "license-state.json");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { code: "SERVICE_UNAVAILABLE", message: "The license service is temporarily unavailable." },
    }), { status: 503, headers: { "Content-Type": "application/json" } })));

    await expect(activateSelfHostLicense({
      teamId: "team-1",
      teamName: "Team One",
      licenseKey: "license-key",
      memberCount: 0,
    })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", status: 503 });
  });

  it("reports a proxy redirect instead of following it", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/erd");
    useTemporaryDirectory();
    process.env.ERDBPRO_LICENSE_API_URL = "https://license.example.test";
    process.env.ERDBPRO_LICENSE_STATE_FILE = path.join(temporaryDirectory, "license-state.json");
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, {
      status: 302,
      headers: { Location: "https://access.example.test/login" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(activateSelfHostLicense({
      teamId: "team-1",
      teamName: "Team One",
      licenseKey: "license-key",
      memberCount: 0,
    })).rejects.toMatchObject({ code: "LICENSE_REQUEST_REJECTED", status: 302 });
    expect(fetchMock.mock.calls[0][1].redirect).toBe("manual");
  });

  it("accepts a valid signed team entitlement", () => {
    const installationId = "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa";
    const entitlement = verifySignedEntitlement(signedEntitlement(installationId), installationId);

    expect(entitlement).toMatchObject({
      licenseId: "01a070a2-beb5-705e-9227-9f4c66e98241",
      bindingGeneration: 2,
      planCode: "team-10",
      maxMembers: 10,
      maxTeams: 2,
      organizationType: "team",
      features: { team_files: true },
    });
    expect(hasEntitlementCapability(entitlement, "team_files")).toBe(true);
  });

  it("accepts the instance-license audience issued by the current SaaS", () => {
    const installationId = "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa";

    expect(() => verifySignedEntitlement(
      signedEntitlement(installationId, ["team_files"], "erd-self-host-instance-license"),
      installationId,
    )).not.toThrow();
  });

  it("activates one instance license and reports global usage", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/erd");
    useTemporaryDirectory();
    process.env.ERDBPRO_LICENSE_API_URL = "https://license.example.test";
    process.env.ERDBPRO_LICENSE_STATE_FILE = path.join(temporaryDirectory, "license-state.json");
    const installationId = getInstallationId();
    const token = signedEntitlement(installationId, ["team_files"], "erd-self-host-instance-license");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      client_token: "instance-client-token",
      signed_entitlement: token,
      license: { code_last_four: "ABCD" },
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const { entitlement } = await activateSelfHostInstanceLicense({
      licenseKey: "license-key",
      teamCount: 2,
      memberCount: 8,
    });

    expect(entitlement.maxTeams).toBe(2);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      usage: { team_count: 2, member_count: 8 },
    });
  });

  it("sends a capacity report and recognizes the SaaS acknowledgement", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/erd");
    useTemporaryDirectory();
    process.env.ERDBPRO_LICENSE_API_URL = "https://license.example.test";
    const installationId = getInstallationId();
    const issuedAt = Math.floor(Date.now() / 1000);
    const token = signedEntitlement(
      installationId,
      ["team_files"],
      "erd-self-host-instance-license",
      issuedAt,
      issuedAt + 3600,
    );
    storeInstanceLicense({
      installationId,
      clientToken: "instance-client-token",
      signedEntitlement: token,
      licenseId: "01a070a2-beb5-705e-9227-9f4c66e98241",
      bindingGeneration: 2,
      codeLastFour: "ABCD",
      lastCheckedAt: new Date().toISOString(),
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      signed_entitlement: token,
      capacity_report: { accepted: true, kind: "daily", exceeded: false },
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkSelfHostInstanceLicense(
      { teamCount: 2, memberCount: 8 },
      { kind: "daily" },
    );

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      usage: { team_count: 2, member_count: 8 },
      usage_report: { kind: "daily" },
    });
    expect(result.capacityReport).toEqual({ accepted: true, exceeded: false });
  });

  it.each([
    { plan_code: "package-b", limits: { max_teams: 5, max_members: 50 } },
    { plan_code: "package-a", limits: { max_teams: 1, max_members: 2 } },
    { plan_code: "personal", organization_type: "personal", limits: { max_teams: 0, max_members: 0 } },
  ])("refreshes $plan_code limits without replacing license binding or installation identity", async (overrides) => {
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/erd");
    useTemporaryDirectory();
    process.env.ERDBPRO_LICENSE_API_URL = "https://license.example.test";
    process.env.ERDBPRO_LICENSE_STATE_FILE = path.join(temporaryDirectory, "license-state.json");
    const installationId = getInstallationId();
    const keys = generateKeyPairSync("ed25519");
    const issuedAt = Math.floor(Date.now() / 1000);
    const original = signedEntitlement(installationId, ["team_files"], "erd-self-host-instance-license", issuedAt, issuedAt + 3600, {}, keys);
    const updated = signedEntitlement(installationId, ["team_files"], "erd-self-host-instance-license", issuedAt, issuedAt + 3600, overrides, keys);
    storeInstanceLicense({ installationId, clientToken: "same-binding-token", signedEntitlement: original, licenseId: "01a070a2-beb5-705e-9227-9f4c66e98241", bindingGeneration: 2, codeLastFour: "ABCD", lastCheckedAt: new Date().toISOString() });
    const identity = readFileSync(path.join(temporaryDirectory, "installation-identity.json"), "utf8");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ signed_entitlement: updated }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { entitlement } = await checkSelfHostInstanceLicense({ teamCount: 2, memberCount: 8 });
    expect(entitlement).toMatchObject({ planCode: overrides.plan_code, maxTeams: overrides.limits.max_teams, maxMembers: overrides.limits.max_members });
    expect(getStoredInstanceLicense()).toMatchObject({ installationId, clientToken: "same-binding-token", bindingGeneration: 2, signedEntitlement: updated });
    expect(readFileSync(path.join(temporaryDirectory, "installation-identity.json"), "utf8")).toBe(identity);
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get("Authorization")).toBe("Bearer same-binding-token");
  });

  it.each([
    { sub: "01a070a2-beb5-705e-9227-9f4c66e98242" },
    { binding_generation: 3 },
  ])("rejects a check response for a different license or binding without overwriting local state", async (overrides) => {
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/erd");
    useTemporaryDirectory();
    process.env.ERDBPRO_LICENSE_API_URL = "https://license.example.test";
    process.env.ERDBPRO_LICENSE_STATE_FILE = path.join(temporaryDirectory, "license-state.json");
    const installationId = getInstallationId();
    const issuedAt = Math.floor(Date.now() / 1000);
    const token = signedEntitlement(installationId, ["team_files"], "erd-self-host-instance-license", issuedAt, issuedAt + 3600, overrides);
    storeInstanceLicense({ installationId, clientToken: "original-token", signedEntitlement: "original-snapshot", licenseId: "01a070a2-beb5-705e-9227-9f4c66e98241", bindingGeneration: 2, codeLastFour: "ABCD", lastCheckedAt: new Date().toISOString() });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ signed_entitlement: token }), { status: 200 })));
    await expect(checkSelfHostInstanceLicense({ teamCount: 1, memberCount: 1 })).rejects.toMatchObject({ code: "LICENSE_BINDING_MISMATCH" });
    expect(getStoredInstanceLicense()).toMatchObject({ licenseId: "01a070a2-beb5-705e-9227-9f4c66e98241", clientToken: "original-token", signedEntitlement: "original-snapshot" });
  });

  it("keeps legacy Team leases when state is upgraded for an instance lease", () => {
    useTemporaryDirectory();
    const stateFile = path.join(temporaryDirectory, "license-state.json");
    process.env.ERDBPRO_LICENSE_STATE_FILE = stateFile;
    const installationId = getInstallationId();
    const legacyLicense = {
      teamId: "team-1",
      installationId,
      clientToken: "legacy-token",
      signedEntitlement: "legacy-entitlement",
      licenseId: "01a070a2-beb5-705e-9227-9f4c66e98241",
      bindingGeneration: 1,
      codeLastFour: "ABCD",
      lastCheckedAt: new Date().toISOString(),
    };
    writeFileSync(stateFile, JSON.stringify({ version: 1, installationId, licenses: { "team-1": legacyLicense } }));

    storeInstanceLicense({
      ...legacyLicense,
      clientToken: "instance-token",
    });

    expect(getStoredLicense("team-1")).toMatchObject(legacyLicense);
    expect(JSON.parse(readFileSync(stateFile, "utf8"))).toMatchObject({
      version: 2,
      licenses: { "team-1": legacyLicense },
      instanceLicense: { clientToken: "instance-token" },
    });
  });

  it.each([
    { organization_type: "personal", limits: { max_teams: 1, max_members: 0 } },
    { organization_type: "personal", limits: { max_teams: 0, max_members: 1 } },
    { organization_type: "team", limits: { max_teams: 0, max_members: 0 } },
  ])("rejects invalid capacity for the signed organization type", (overrides) => {
    const installationId = "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa";
    const issuedAt = Math.floor(Date.now() / 1000);
    expect(() => verifySignedEntitlement(signedEntitlement(installationId, [], "erd-self-host-instance-license", issuedAt, issuedAt + 3600, overrides), installationId)).toThrow("LICENSE_ENTITLEMENT_INVALID");
  });

  it("enables only explicitly signed capabilities", () => {
    const installationId = "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa";
    const entitlement = verifySignedEntitlement(signedEntitlement(installationId, {
      member_billing: true,
      team_files: false,
      "invalid-key": true,
      string_value: "true",
    }), installationId);

    expect(hasEntitlementCapability(entitlement, "member_billing")).toBe(true);
    expect(hasEntitlementCapability(entitlement, "team_files")).toBe(false);
    expect(hasEntitlementCapability(entitlement, "invalid-key")).toBe(false);
    expect(hasEntitlementCapability(entitlement, "string_value")).toBe(false);
  });

  it("rejects a payload changed after signing", () => {
    const installationId = "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa";
    const token = signedEntitlement(installationId);
    const [header, , signature] = token.split(".");
    const tamperedClaims = encode({
      iss: "https://license.example.test",
      aud: "erd-self-host",
      product_type: "self_host",
      client_type: "web",
      installation_id: installationId,
      sub: "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa",
      jti: "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      binding_generation: 2,
      organization_type: "team",
      limits: { max_members: 1000 },
    });

    expect(() => verifySignedEntitlement(`${header}.${tamperedClaims}.${signature}`, installationId))
      .toThrowError(LicenseClientError);
    try {
      verifySignedEntitlement(`${header}.${tamperedClaims}.${signature}`, installationId);
    } catch (error) {
      expect(error).toMatchObject({ code: "LICENSE_SIGNATURE_INVALID" });
    }
  });

  it("ignores a configured public key outside test mode", () => {
    const installationId = "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa";
    const token = signedEntitlement(installationId);
    process.env.NODE_ENV = "production";

    expect(() => verifySignedEntitlement(token, installationId))
      .toThrowError(LicenseClientError);
    try {
      verifySignedEntitlement(token, installationId);
    } catch (error) {
      expect(error).toMatchObject({ code: "LICENSE_SIGNATURE_INVALID" });
    }
  });

  it("bundles a distinct Ed25519 key for each official key ID during the rotation", () => {
    const keys = [...OFFICIAL_LICENSE_PUBLIC_KEYS.values()].map((pem) => createPublicKey(pem));

    expect([...OFFICIAL_LICENSE_PUBLIC_KEYS.keys()]).toEqual(["production-1", "production-2"]);
    expect(keys.map((key) => key.asymmetricKeyType)).toEqual(["ed25519", "ed25519"]);
    expect(keys[0].equals(keys[1])).toBe(false);
  });

  it.each(["production-9", "staging-1", "constructor", undefined])("rejects an official entitlement with the untrusted key ID %s", (kid) => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const signingInput = `${encode({ alg: "EdDSA", typ: "JWT", kid })}.${encode({ iss: "https://erdbuilderpro.com", env: "production" })}`;
    const signature = sign(null, Buffer.from(signingInput), privateKey).toString("base64url");
    process.env.NODE_ENV = "production";

    expect(() => verifySignedEntitlement(`${signingInput}.${signature}`, "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa"))
      .toThrowError(expect.objectContaining({ code: "LICENSE_SIGNATURE_INVALID" }));
  });

  it("trusts only the bundled staging key when the install opts into staging", () => {
    const installationId = "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa";
    const keyPair = generateKeyPairSync("ed25519");
    const header = encode({ alg: "EdDSA", typ: "JWT", kid: "staging-1" });
    const claims = encode({ iss: "https://staging-saas.erdbuilderpro.com", env: "staging" });
    const signature = sign(null, Buffer.from(`${header}.${claims}`), keyPair.privateKey).toString("base64url");
    signedEntitlement(installationId, ["team_files"], "erd-self-host", undefined, undefined, {}, keyPair);
    vi.stubEnv("ERDBPRO_LICENSE_ENVIRONMENT", "staging");

    // A self-made key with the staging key ID fails even though .env names that key.
    expect(() => verifySignedEntitlement(`${header}.${claims}.${signature}`, installationId))
      .toThrowError(expect.objectContaining({ code: "LICENSE_SIGNATURE_INVALID" }));
  });

  it("keeps a signed instance lease available only during offline grace", () => {
    useTemporaryDirectory();
    process.env.ERDBPRO_LICENSE_STATE_FILE = path.join(temporaryDirectory, "license-state.json");
    const installationId = getInstallationId();
    const now = Math.floor(Date.now() / 1000);
    const issuedAt = now - 26 * 60 * 60;
    const token = signedEntitlement(installationId, ["team_files"], "erd-self-host-instance-license", issuedAt, issuedAt + 3600);
    const state = {
      installationId,
      clientToken: "instance-token",
      signedEntitlement: token,
      licenseId: "01a070a2-beb5-705e-9227-9f4c66e98241",
      bindingGeneration: 2,
      codeLastFour: "ABCD",
      lastCheckedAt: new Date(issuedAt * 1000).toISOString(),
    };
    storeInstanceLicense(state);

    expect(() => verifyStoredInstanceLicense()).toThrowError(expect.objectContaining({ code: "LICENSE_EXPIRED" }));
    expect(verifyStoredInstanceLicense({ allowGrace: true }).entitlement).toMatchObject({ bindingGeneration: 2 });

    const expiredAt = now - 73 * 60 * 60;
    storeInstanceLicense({
      ...state,
      signedEntitlement: signedEntitlement(installationId, ["team_files"], "erd-self-host-instance-license", expiredAt, expiredAt + 3600),
      lastCheckedAt: new Date(expiredAt * 1000).toISOString(),
    });
    expect(() => verifyStoredInstanceLicense({ allowGrace: true })).toThrowError(expect.objectContaining({ code: "LICENSE_EXPIRED" }));
  });

  it("still describes an expired instance license so it does not read as never activated (BUG-127)", () => {
    useTemporaryDirectory();
    process.env.ERDBPRO_LICENSE_STATE_FILE = path.join(temporaryDirectory!, "license-state.json");
    expect(describeStoredInstanceLicense()).toBeNull();

    const installationId = getInstallationId();
    const expiredAt = Math.floor(Date.now() / 1000) - 73 * 60 * 60;
    const state = {
      installationId,
      clientToken: "instance-token",
      signedEntitlement: signedEntitlement(installationId, ["team_files"], "erd-self-host-instance-license", expiredAt, expiredAt + 3600),
      licenseId: "01a070a2-beb5-705e-9227-9f4c66e98241",
      bindingGeneration: 1,
      codeLastFour: "E822",
      lastCheckedAt: new Date(expiredAt * 1000).toISOString(),
    };
    storeInstanceLicense(state);

    expect(() => verifyStoredInstanceLicense({ allowGrace: true })).toThrowError(expect.objectContaining({ code: "LICENSE_EXPIRED" }));
    expect(describeStoredInstanceLicense()).toEqual({
      planCode: "team-10",
      codeLastFour: "E822",
      lastCheckedAt: state.lastCheckedAt,
    });

    storeInstanceLicense({ ...state, signedEntitlement: "not.a.lease" });
    expect(describeStoredInstanceLicense()).toEqual({ planCode: null, codeLastFour: "E822", lastCheckedAt: state.lastCheckedAt });
  });
});

describe("official license service defaults (SH-008)", () => {
  const OFFICIAL_ISSUER = "https://www.erdbuilderpro.com";

  function useLicenseEnvDefaults() {
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/erd");
    useTemporaryDirectory();
    delete process.env.ERDBPRO_LICENSE_API_URL;
  }

  function officialEntitlement(installationId: string, issuer = OFFICIAL_ISSUER, keyPair = generateKeyPairSync("ed25519")) {
    const issuedAt = Math.floor(Date.now() / 1000);
    const token = signedEntitlement(installationId, ["team_files"], "erd-self-host-instance-license", issuedAt, issuedAt + 3600, { iss: issuer }, keyPair);
    delete process.env.ERDBPRO_LICENSE_ISSUER;
    return token;
  }

  function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }

  it("activates and checks against the official license service when no license env is set", async () => {
    useLicenseEnvDefaults();
    const installationId = getInstallationId();
    const keys = generateKeyPairSync("ed25519");
    const token = officialEntitlement(installationId, OFFICIAL_ISSUER, keys);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ client_token: "official-token", signed_entitlement: token, license: { code_last_four: "WXYZ" } }))
      .mockResolvedValueOnce(jsonResponse({ signed_entitlement: token }));
    vi.stubGlobal("fetch", fetchMock);

    const activated = await activateSelfHostInstanceLicense({ licenseKey: "license-key", teamCount: 1, memberCount: 3 });
    const checked = await checkSelfHostInstanceLicense({ teamCount: 1, memberCount: 3 });

    expect(activated.entitlement.planCode).toBe("team-10");
    expect(checked.entitlement.licenseId).toBe(activated.entitlement.licenseId);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://license.erdbuilderpro.com/api/v1/license-client/self_host/activate");
    expect(String(fetchMock.mock.calls[1][0])).toBe("https://license.erdbuilderpro.com/api/v1/license-client/self_host/check");
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "POST", redirect: "manual" });
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get("Authorization")).toBe("Bearer official-token");
    expect(verifyStoredInstanceLicense().entitlement.licenseId).toBe(activated.entitlement.licenseId);
  });

  it("reports the license service's own error instead of a missing configuration", async () => {
    useLicenseEnvDefaults();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: { code: "LICENSE_NOT_FOUND" } }, 404)));

    await expect(activateSelfHostInstanceLicense({ licenseKey: "invalid-key", teamCount: 0, memberCount: 0 }))
      .rejects.toMatchObject({ code: "LICENSE_NOT_FOUND", status: 404 });
  });

  it.each(["", "   "])("treats a blank API URL (%j) as unset", async (blank) => {
    useLicenseEnvDefaults();
    process.env.ERDBPRO_LICENSE_API_URL = blank;
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ error: { code: "LICENSE_NOT_FOUND" } }, 404));
    vi.stubGlobal("fetch", fetchMock);

    await expect(activateSelfHostInstanceLicense({ licenseKey: "invalid-key", teamCount: 0, memberCount: 0 })).rejects.toMatchObject({ code: "LICENSE_NOT_FOUND" });
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://license.erdbuilderpro.com/api/v1/license-client/self_host/activate");
  });

  it("prefers a configured API URL over the official service", async () => {
    useLicenseEnvDefaults();
    process.env.ERDBPRO_LICENSE_API_URL = "https://staging-saas.example.test/some/path";
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ error: { code: "LICENSE_NOT_FOUND" } }, 404));
    vi.stubGlobal("fetch", fetchMock);

    await expect(activateSelfHostInstanceLicense({ licenseKey: "invalid-key", teamCount: 0, memberCount: 0 })).rejects.toMatchObject({ code: "LICENSE_NOT_FOUND" });
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://staging-saas.example.test/api/v1/license-client/self_host/activate");
  });

  it("keeps requiring HTTPS for a configured API URL in production", async () => {
    useLicenseEnvDefaults();
    process.env.NODE_ENV = "production";
    process.env.ERDBPRO_LICENSE_API_URL = "http://license.example.test";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(activateSelfHostInstanceLicense({ licenseKey: "license-key", teamCount: 0, memberCount: 0 }))
      .rejects.toMatchObject({ code: "LICENSE_API_MUST_USE_HTTPS", status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["https://erdbuilderpro.com", "https://www.erdbuilderpro.com"])("accepts the official issuer %s when no issuer is configured", (issuer) => {
    const installationId = "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa";
    const token = officialEntitlement(installationId, issuer);

    expect(verifySignedEntitlement(token, installationId)).toMatchObject({ planCode: "team-10" });
  });

  it("rejects any other issuer when no issuer is configured", () => {
    const installationId = "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa";
    const token = officialEntitlement(installationId, "https://staging-saas.erdbuilderpro.com");

    expect(() => verifySignedEntitlement(token, installationId)).toThrowError(expect.objectContaining({ code: "LICENSE_ENTITLEMENT_INVALID" }));
  });

  it("accepts only the configured issuer when one is set", () => {
    const installationId = "018f3f7e-1c33-43f2-a4e4-19b55e61d3fa";
    const token = officialEntitlement(installationId);
    process.env.ERDBPRO_LICENSE_ISSUER = "https://staging-saas.erdbuilderpro.com";

    expect(() => verifySignedEntitlement(token, installationId)).toThrowError(expect.objectContaining({ code: "LICENSE_ENTITLEMENT_INVALID" }));
  });
});

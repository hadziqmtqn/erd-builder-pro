import { Router, type NextFunction, type Request, type Response } from "express";

import { getInstallMode } from "../../lib/config.js";
import { authenticate, rejectInSsoMode } from "../../lib/middleware.js";
import { requireAdmin } from "../../lib/security.js";
import { activateSelfHostInstanceLicense, checkSelfHostInstanceLicense, describeStoredInstanceLicense, LicenseClientError, verifyStoredInstanceLicense } from "../../lib/license-client.js";
import { instanceLicenseUsage } from "../../lib/instance-license-usage.js";
import { reportSelfHostCapacityChange, startSelfHostCapacityReportScheduler } from "../../lib/self-host-capacity-report.js";

export function blockDesktopCliLicenseManagement(_req: Request, res: Response, next: NextFunction): void {
  const installMode = getInstallMode();
  if (installMode === "desktop" || installMode === "cli") {
    res.status(404).json({ error: "Not found" });
    return;
  }
  next();
}

const router = Router();
router.use(blockDesktopCliLicenseManagement);

router.use(authenticate);
router.use(rejectInSsoMode);
router.use((req, res, next) => {
  if (!requireAdmin(req, res)) return;
  next();
});

type StoredInstanceLicenseState = ReturnType<typeof verifyStoredInstanceLicense>["state"];

function statusPayload(entitlement: ReturnType<typeof verifyStoredInstanceLicense>["entitlement"], state?: StoredInstanceLicenseState) {
  return { active: true, planCode: entitlement.planCode, expiresAt: new Date(entitlement.expiresAt * 1000), maxTeams: entitlement.maxTeams, maxMembers: entitlement.maxMembers, ...(state ? { codeLastFour: state.codeLastFour, lastCheckedAt: state.lastCheckedAt } : {}) };
}

router.get("/status", async (_req, res) => {
  try {
    const { entitlement, state } = verifyStoredInstanceLicense({ allowGrace: true });
    res.json({ ...statusPayload(entitlement, state), usage: await instanceLicenseUsage() });
  } catch (error) {
    // A stored license that stopped granting access (for example expired) is
    // still described, so the admin can see which license it was and check it
    // again after renewing in SaaS (BUG-127).
    const stored = describeStoredInstanceLicense();
    res.json({
      active: false,
      code: error instanceof LicenseClientError ? error.code : "LICENSE_STATE_INVALID",
      hasStoredLicense: stored !== null,
      ...(stored ?? {}),
      usage: await instanceLicenseUsage(),
    });
  }
});

router.post("/activate", async (req, res) => {
  const licenseKey = typeof req.body?.license_key === "string" ? req.body.license_key.trim() : "";
  if (!licenseKey) return res.status(400).json({ error: "license_key is required" });
  try {
    const usage = await instanceLicenseUsage();
    const result = await activateSelfHostInstanceLicense({ licenseKey, ...(typeof req.body?.activation_grant === "string" ? { activationGrant: req.body.activation_grant.trim() } : {}), ...usage });
    startSelfHostCapacityReportScheduler();
    reportSelfHostCapacityChange();
    res.json({ ...statusPayload(result.entitlement, result.state), usage });
  } catch (error) {
    const status = error instanceof LicenseClientError ? error.status : 500;
    res.status(status).json({ error: "License activation failed", code: error instanceof LicenseClientError ? error.code : "LICENSE_ACTIVATION_FAILED" });
  }
});

router.post("/check", async (_req, res) => {
  try {
    const usage = await instanceLicenseUsage();
    const result = await checkSelfHostInstanceLicense(usage);
    res.json({ ...statusPayload(result.entitlement, result.state), usage });
  } catch (error) {
    const status = error instanceof LicenseClientError ? error.status : 500;
    res.status(status).json({ error: "License check failed", code: error instanceof LicenseClientError ? error.code : "LICENSE_CHECK_FAILED" });
  }
});

export default router;

import { createClient } from "@supabase/supabase-js";
import { S3Client } from "@aws-sdk/client-s3";
import dotenv from "dotenv";
import fs from "fs";
import { logger } from "./logger.js";

dotenv.config({ quiet: process.env.ERDBPRO_MCP_STDIO === "1" });

export const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
export const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
export const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY || "";

function resolveAppTimezone(): string {
  const candidate = process.env.APP_TIMEZONE?.trim() || process.env.TZ?.trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format();
    return candidate;
  } catch {
    return "UTC";
  }
}

/** Deployment timezone used by server-side local formatting and logs. */
export const APP_TIMEZONE = resolveAppTimezone();
if (process.env.APP_TIMEZONE?.trim()) process.env.TZ = APP_TIMEZONE;

// R2 Config
export const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID || "";
export const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || "";
export const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || "";
export const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME || "";
export const R2_PUBLIC_URL = process.env.R2_PUBLIC_URL || "";

// GitHub Config
export const GITHUB_TOKEN = process.env.GITHUB_TOKEN || "";
export const GITHUB_REPO_OWNER = process.env.GITHUB_REPO_OWNER || "";
export const GITHUB_REPO_NAME = process.env.GITHUB_REPO_NAME || "";

/** Why PLAYGROUND_MODE is ignored here. The Playground only runs where no account can exist, so any of these stops it. */
function playgroundConflict(): string | null {
  if (process.env.AUTH_MODE?.trim().toLowerCase() === "sso") return "AUTH_MODE=sso is set";
  if (["desktop", "cli"].includes(process.env.ERD_INSTALL_MODE || "")) return "this is a Desktop or CLI install";
  if (process.env.DATABASE_URL) return "DATABASE_URL is set";
  if (SUPABASE_URL) return "SUPABASE_URL or VITE_SUPABASE_URL is set";
  return null;
}

function playgroundRequested(): boolean {
  return process.env.PLAYGROUND_MODE?.trim().toLowerCase() === "true";
}

/** Login-free public demo: every visitor is a guest, files stay in their browser and the server has no database (ERD-012.1). */
export function isPlaygroundMode(): boolean {
  return playgroundRequested() && playgroundConflict() === null;
}

/** AI Chat for visitors without an account. The Playground never offers it. */
export function isGuestAiEnabled(): boolean {
  return !isPlaygroundMode() && process.env.GUEST_AI_ENABLED === "true";
}

if (playgroundRequested() && playgroundConflict()) {
  logger.warn({ reason: playgroundConflict() }, `PLAYGROUND_MODE is ignored because ${playgroundConflict()}. The normal login stays on.`);
}

/** True when the database is SQLite. The Docker image uses SQLite too, so use isDesktopInstall() for app behavior. */
export function isDesktopMode(): boolean {
  const dbUrl = process.env.DATABASE_URL || "";
  return dbUrl === "" || dbUrl.startsWith("file:") || dbUrl.endsWith(".db");
}

export function getInstallMode(): string {
  // The CLI launcher and the Docker image declare their mode. /.dockerenv is missing in Kiri, Podman and Kubernetes.
  const declaredMode = process.env.ERD_INSTALL_MODE;
  if (declaredMode === "cli" || declaredMode === "docker") return declaredMode;
  if (process.env.VERCEL) return "vercel";
  if (process.env.DOCKER || isInDocker()) return "docker";
  // No DATABASE_URL means "nothing is stored here" in the Playground, not the Desktop app.
  if (isPlaygroundMode()) return "web";
  if (isDesktopMode()) return "desktop";
  return "web";
}

/**
 * Desktop (Tauri) and CLI are single-user apps on the user's own machine: they sign in automatically and the user is
 * admin. Every other install, Docker on SQLite included, signs in with a password and checks each user's SuperAdmin flag.
 */
export function isDesktopInstall(): boolean {
  if (!isDesktopMode()) return false;
  const mode = getInstallMode();
  return mode === "desktop" || mode === "cli";
}

function isInDocker(): boolean {
  try {
    return fs.existsSync("/.dockerenv");
  } catch {
    return false;
  }
}

/** True when using local PostgreSQL (no Supabase auth). */
export function isLocalPostgres(): boolean {
  const dbUrl = process.env.DATABASE_URL || "";
  if (isDesktopMode()) return false;
  // PostgreSQL URL without Supabase configuration → local auth
  return dbUrl.startsWith("postgresql://") && !SUPABASE_URL;
}

/** True when auth is handled locally (desktop/SQLite or local PostgreSQL). */
export function useLocalAuth(): boolean {
  return isDesktopMode() || isLocalPostgres();
}

export function isSsoAuthMode(): boolean {
  // Desktop and CLI are always local installations. AUTH_MODE belongs only to
  // the official Cloud runtime, even if a developer .env also contains it.
  if (["desktop", "cli"].includes(process.env.ERD_INSTALL_MODE || "")) return false;
  return isLocalPostgres() && process.env.AUTH_MODE?.trim().toLowerCase() === "sso";
}

export function getSsoConfig() {
  const issuerUrl = process.env.SSO_ISSUER_URL?.replace(/\/+$/, "") || "";
  const clientId = process.env.SSO_CLIENT_ID?.trim() || "";
  const redirectUri = process.env.SSO_REDIRECT_URI?.trim() || "";
  const appUrl = process.env.APP_URL?.replace(/\/+$/, "") || "";
  const urls = [issuerUrl, redirectUri, appUrl];
  const validUrls = urls.every((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" || (process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname));
    } catch {
      return false;
    }
  });
  return {
    issuerUrl,
    clientId,
    redirectUri,
    appUrl,
    configured: isLocalPostgres() && Boolean(clientId) && validUrls,
  };
}

export function getCloudAiMachineConfig() {
  const { issuerUrl } = getSsoConfig();
  return {
    issuerUrl,
    clientId: process.env.CLOUD_AI_CONFIG_CLIENT_ID?.trim() || "",
    clientSecret: process.env.CLOUD_AI_CONFIG_CLIENT_SECRET?.trim() || "",
  };
}

export function getCloudTelemetryConfig() {
  const { issuerUrl } = getSsoConfig();
  return {
    issuerUrl,
    clientId: process.env.CLOUD_TELEMETRY_CLIENT_ID?.trim() || "",
    clientSecret: process.env.CLOUD_TELEMETRY_CLIENT_SECRET?.trim() || "",
    deploymentId: process.env.CLOUD_TELEMETRY_DEPLOYMENT_ID?.trim() || "",
    tenantRef: process.env.CLOUD_TELEMETRY_TENANT_REF?.trim() || "",
    version: process.env.APP_VERSION?.trim() || process.env.npm_package_version?.trim() || "unknown",
  };
}

export function getCloudFeedbackConfig() {
  const { issuerUrl } = getSsoConfig();
  return {
    issuerUrl,
    clientId: process.env.CLOUD_FEEDBACK_CLIENT_ID?.trim() || "",
    clientSecret: process.env.CLOUD_FEEDBACK_CLIENT_SECRET?.trim() || "",
  };
}

export function getCloudWebhookSecret(): string {
  return process.env.CLOUD_WEBHOOK_SECRET?.trim() || "";
}

export function getCloudAiEncryptionKey(): string {
  return process.env.CLOUD_AI_ENCRYPTION_KEY?.trim() || "";
}

// Initialize Supabase
const SUPABASE_CLIENT_KEY = SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY;
export let supabase: any = null;
try {
  if (SUPABASE_URL && SUPABASE_CLIENT_KEY) {
    supabase = createClient(SUPABASE_URL, SUPABASE_CLIENT_KEY);
  }
} catch (err) {
  logger.error({ err }, "Failed to initialize Supabase client");
}

// Initialize S3/R2
export let s3Client: S3Client | null = null;
if (R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY) {
  const accountId = R2_ACCOUNT_ID.includes(".r2.cloudflarestorage.com") 
    ? R2_ACCOUNT_ID.split(".")[0].replace("https://", "")
    : R2_ACCOUNT_ID;

  s3Client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: R2_ACCESS_KEY_ID,
      secretAccessKey: R2_SECRET_ACCESS_KEY,
    },
    forcePathStyle: false, 
  });
}

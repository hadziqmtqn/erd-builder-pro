import { scryptSync, randomBytes, randomUUID } from "crypto";
import { prisma } from "./prisma.js";
import { logger } from "./logger.js";

const SESSION_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/** Desktop default credentials — embedded in the bundled app, not a secret. */
export const DESKTOP_DEFAULT_EMAIL = "admin@local.dev";
export const DESKTOP_DEFAULT_PASSWORD = "admin123";

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(":");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return key === hash;
}

/** The account that Desktop and CLI sign in, made when the database has none. */
export async function findOrCreateDesktopUser() {
  return await prisma!.user.findFirst({ where: { email: DESKTOP_DEFAULT_EMAIL } })
    ?? await prisma!.user.create({
      data: { email: DESKTOP_DEFAULT_EMAIL, name: "Admin", password: hashPassword(DESKTOP_DEFAULT_PASSWORD) },
    });
}

export async function createSession(userId: string, email: string, name: string | null): Promise<string> {
  const token = randomUUID();

  // Clean expired sessions for this user
  const cutoff = new Date(Date.now() - SESSION_EXPIRY_MS);
  try {
    await (prisma as any)?.session.deleteMany({
      where: { userId, createdAt: { lt: cutoff } },
    });
  } catch { /* ignore cleanup errors */ }

  try {
    await (prisma as any)?.session.create({
      data: { token, userId, email, name },
    });
  } catch (err) {
    logger.error({ err }, "Failed to create session");
  }

  return token;
}

export async function getSession(token: string) {
  try {
    const row = await (prisma as any)?.session.findFirst({
      where: { token },
      select: { userId: true, email: true, name: true, createdAt: true },
    });

    if (!row) return undefined;

    const age = Date.now() - row.createdAt.getTime();
    if (age > SESSION_EXPIRY_MS) {
      await (prisma as any)?.session.deleteMany({ where: { token } }).catch(() => {});
      return undefined;
    }

    return { userId: row.userId, email: row.email, name: row.name, createdAt: row.createdAt };
  } catch {
    return undefined;
  }
}

export async function deleteSession(token: string): Promise<void> {
  try {
    await (prisma as any)?.session.deleteMany({ where: { token } });
  } catch { /* ignore */ }
}

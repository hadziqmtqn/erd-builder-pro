import type { Request } from "express";

import { supabase, useLocalAuth } from "./config.js";
import { getSession } from "./desktop-auth.js";

/** The signed-in user behind a request to a route that also serves guests, or undefined. */
export async function resolveRequestUserId(req: Request): Promise<string | undefined> {
  if ((req as any).user?.id) return (req as any).user.id;
  try {
    const token = req.cookies?.token || (req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7)
      : undefined);
    if (!token) return undefined;

    if (useLocalAuth()) return (await getSession(token))?.userId;

    if (supabase) {
      const { data: { user } } = await supabase.auth.getUser(token);
      return user?.id;
    }
  } catch {
    // Invalid auth must fail closed as guest, never fall through to another user's config.
  }
  return undefined;
}

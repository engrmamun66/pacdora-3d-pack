import "server-only";
import { redirect } from "next/navigation";
import { isHttpUrl } from "@/lib/http-url";
import { db } from "./db";
import { getSession } from "./session";

export const SUPERADMIN = "superadmin";

/**
 * The signed-in super admin, or null. The role is read from the database on every
 * call (never from a cookie), so removing the role or suspending the account takes
 * effect immediately.
 */
export async function getSuperAdmin() {
  const session = await getSession();
  if (!session) return null;
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true, role: true, banned: true, emailVerified: true },
  });
  return user && user.role === SUPERADMIN && !user.banned && user.emailVerified ? user : null;
}

/** The signed-in super admin, or a redirect to /doraadmin/login. Call it in every admin page and every admin server action. */
export async function requireSuperAdmin() {
  const user = await getSuperAdmin();
  if (!user) redirect("/doraadmin/login");
  return user;
}

/** The page a template's drawing came from, for the public pages: null for everyone who is not a super admin, so it never reaches a Client's browser. */
export async function getSourceUrlForAdmin(templateId: string): Promise<string | null> {
  if (!(await getSuperAdmin())) return null;
  const row = await db.template.findUnique({ where: { id: templateId }, select: { sourceUrl: true } });
  return row?.sourceUrl && isHttpUrl(row.sourceUrl) ? row.sourceUrl : null;
}

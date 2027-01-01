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

/** What only a super admin gets beside a template on the public pages. */
export interface AdminTemplateLinks {
  /** The edit page of the template. */
  edit: string;
  /** The page its drawing came from, to compare the two. */
  source: string | null;
}

/** Null for everyone who is not a super admin, so none of it reaches a Client's browser. */
export async function getAdminTemplateLinks(templateId: string): Promise<AdminTemplateLinks | null> {
  if (!(await getSuperAdmin())) return null;
  const row = await db.template.findUnique({ where: { id: templateId }, select: { id: true, sourceUrl: true } });
  return row && { edit: `/doraadmin/templates/${row.id}/edit`, source: row.sourceUrl && isHttpUrl(row.sourceUrl) ? row.sourceUrl : null };
}

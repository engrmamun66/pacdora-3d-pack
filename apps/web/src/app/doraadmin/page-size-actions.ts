"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { readPageSize } from "@/lib/admin-paging";
import { requireSuperAdmin } from "@/server/admin";
import { PAGE_SIZE_COOKIE } from "@/server/admin-page-size";

/** Keep how many rows a page of the admin lists has, and open the list (its address with the filters) again. Only admin addresses are opened. */
export async function setAdminPageSize(size: unknown, back: unknown): Promise<void> {
  await requireSuperAdmin();
  (await cookies()).set(PAGE_SIZE_COOKIE, String(readPageSize(size)), { path: "/doraadmin", maxAge: 365 * 86_400, sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production" });
  const to = new URL(typeof back === "string" ? back : "/doraadmin", "http://localhost");
  redirect(to.pathname.startsWith("/doraadmin") ? to.pathname + to.search : "/doraadmin");
}

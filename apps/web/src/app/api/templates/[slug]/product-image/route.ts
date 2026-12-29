import { NextResponse } from "next/server";
import { productImageId, shownProductImages } from "@/lib/product-images";
import { auth } from "@/server/auth";
import { db } from "@/server/db";
import { storage } from "@/server/storage";

/**
 * A product image of a template, for the template list and a Client's own templates (signed-in users, like the template pages).
 * Unpublished templates are visible to super admins, and to a Client who has a project made from it. The URL carries ?v=<file id>, which picks the
 * picture and lets it be cached for good. An id that is gone (an old list) gets the main picture, not kept for long.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/templates/[slug]/product-image">) {
  const { slug } = await ctx.params;
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (slug.length > 80) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const t = await db.template.findUnique({ where: { id: slug }, select: { published: true, productImageKey: true, productImageKeys: true } });
  const keys = t ? shownProductImages(t) : [];
  const asked = new URL(request.url).searchParams.get("v");
  const exact = keys.find((k) => productImageId(k) === asked);
  const key = exact ?? keys[0];
  if (!t || !key) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (!t.published) {
    const u = await db.user.findUnique({ where: { id: session.user.id }, select: { role: true, banned: true } });
    const allowed = u && !u.banned && (u.role === "superadmin" || (await db.project.count({ where: { userId: session.user.id, templateId: slug }, take: 1 })) > 0);
    if (!allowed) return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  const bytes = await storage.get(key);
  if (!bytes) return NextResponse.json({ error: "File missing." }, { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/png",
      "Content-Length": String(bytes.length),
      "Cache-Control": exact ? "private, max-age=31536000, immutable" : "private, max-age=60",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      "Content-Disposition": "inline",
    },
  });
}

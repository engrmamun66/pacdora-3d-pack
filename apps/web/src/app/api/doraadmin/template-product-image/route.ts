import { randomUUID } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { MAX_UPLOAD_BYTES, sniffImage } from "@/lib/image-sniff";
import { changeProductImages, productImages, type ProductImageChange, type ProductImageColumns } from "@/lib/product-images";
import { auth } from "@/server/auth";
import { db } from "@/server/db";
import { isSameOrigin } from "@/server/same-origin";
import { storage } from "@/server/storage";
import { TEMPLATES_TAG } from "@/server/templates-public";
import { imageSize, imageSizeProblem } from "@packaging/vector-scene/images";

const fail = (status: number, message: string) => NextResponse.json({ error: message }, { status });

/** Super admins only; the role is read from the database, never from the request. */
async function adminId(request: Request): Promise<string | null> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const u = await db.user.findUnique({ where: { id: session.user.id }, select: { id: true, role: true, banned: true, emailVerified: true } });
  return u && u.role === "superadmin" && !u.banned && u.emailVerified ? u.id : null;
}

const refresh = (slug: string) => {
  revalidateTag(TEMPLATES_TAG, { expire: 0 });
  revalidatePath("/templates");
  revalidatePath("/doraadmin/templates");
  revalidatePath(`/template/dieline/${slug}`);
};

const validSlug = (v: unknown): v is string => typeof v === "string" && v.length >= 2 && v.length <= 80;
const validId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);

/** Change the list of a template's pictures. The row is locked, so two admins at once never lose a picture. Answers with the new list. */
async function change(slug: string, what: ProductImageChange): Promise<Response> {
  const r = await db.$transaction(async (tx): Promise<{ status: number; message: string } | { columns: ProductImageColumns; dropped: string[] }> => {
    const [row] = await tx.$queryRaw<ProductImageColumns[]>`SELECT "productImageKey", "productImageKeys" FROM "template" WHERE "id" = ${slug} FOR UPDATE`;
    if (!row) return { status: 404, message: "Template not found." };
    const next = changeProductImages(row, what);
    if (typeof next === "string") return { status: 409, message: next };
    await tx.template.update({ where: { id: slug }, data: next.columns });
    return next;
  });
  if ("message" in r) return fail(r.status, r.message);
  for (const key of r.dropped) await storage.delete(key).catch(() => undefined);
  refresh(slug);
  return NextResponse.json({ images: productImages(slug, r.columns) }, { status: what.kind === "add" ? 201 : 200 });
}

/** Add a product image. Multipart fields: "slug", "file" (PNG, 10 MB max) and, to put it in the place of another one, "replace" (the id of that picture). */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return fail(403, "Cross-site request rejected.");
  if (!(await adminId(request))) return fail(403, "Super admin only.");

  const declared = Number(request.headers.get("content-length"));
  if (!Number.isFinite(declared) || declared <= 0) return fail(411, "Content-Length is required.");
  if (declared > MAX_UPLOAD_BYTES + 64 * 1024) return fail(413, "File is larger than 10 MB.");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail(400, "Expected a multipart form upload.");
  }
  const slug = form.get("slug");
  const file = form.get("file");
  const replace = form.get("replace");
  if (!validSlug(slug) || (replace !== null && !validId(replace))) return fail(400, "Invalid template.");
  if (!(file instanceof File) || file.size === 0) return fail(400, "No file uploaded.");
  if (file.size > MAX_UPLOAD_BYTES) return fail(413, "File is larger than 10 MB.");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImage(bytes);
  if (!type || type.mime !== "image/png") return fail(415, "The product image must be a PNG.");
  const problem = imageSizeProblem(imageSize(bytes, type.mime));
  if (problem) return fail(422, `This image cannot be used: ${problem}.`);

  const key = `templates/${randomUUID()}.png`;
  try {
    await storage.put(key, bytes);
  } catch {
    return fail(500, "Could not store the file.");
  }
  const res = await change(slug, replace ? { kind: "replace", id: replace, key } : { kind: "add", key }).catch(() => fail(500, "Could not save the template."));
  if (!res.ok) await storage.delete(key).catch(() => undefined);
  return res;
}

/** Make a picture the main one. Query: ?slug=&image=<id> */
export function PATCH(request: Request) {
  return changeOne(request, "main");
}

/** Delete a picture. Query: ?slug=&image=<id> */
export function DELETE(request: Request) {
  return changeOne(request, "remove");
}

async function changeOne(request: Request, kind: "main" | "remove") {
  if (!isSameOrigin(request)) return fail(403, "Cross-site request rejected.");
  if (!(await adminId(request))) return fail(403, "Super admin only.");
  const q = new URL(request.url).searchParams;
  const slug = q.get("slug");
  const id = q.get("image");
  if (!validSlug(slug) || !validId(id)) return fail(400, "Invalid template.");
  return change(slug, { kind, id });
}

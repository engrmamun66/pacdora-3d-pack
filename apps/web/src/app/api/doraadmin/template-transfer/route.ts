import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { templateListWhere } from "@/lib/template-list-filter";
import { MAX_ITEM_BYTES, endLine, headerLine } from "@/lib/template-transfer";
import { readTransferItem } from "@/lib/template-transfer-item";
import { getSuperAdmin } from "@/server/admin";
import { db } from "@/server/db";
import { isSameOrigin } from "@/server/same-origin";
import { exportTemplateLine, importTemplateItem } from "@/server/template-transfer";
import { TEMPLATES_TAG } from "@/server/templates-public";

const fail = (status: number, message: string) => NextResponse.json({ error: message }, { status });

/**
 * Download templates as an export file (see lib/template-transfer.ts): the ones in ?ids=a,b,c, or all that match the filters of the
 * template list (q, cat, source, status). Built-in templates come from code and are left out.
 */
export async function GET(request: Request) {
  if (!(await getSuperAdmin())) return fail(403, "Super admin only.");
  const params = new URL(request.url).searchParams;
  const ids = params.get("ids")?.split(",").filter(Boolean).slice(0, 1000);
  const filter = ids ? { id: { in: ids } } : templateListWhere((k) => params.get(k) ?? "").where;
  const rows = await db.template.findMany({ where: { AND: [filter, { source: "svg" }] }, select: { id: true }, orderBy: { id: "asc" } });
  if (rows.length === 0) return fail(404, "No imported templates match.");

  const encoder = new TextEncoder();
  const now = new Date();
  let next = -1;
  let count = 0;
  // One template per pull, so a big export never sits in memory. An error breaks the download off: the file then has no end line.
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (next < 0) {
        next = 0;
        return controller.enqueue(encoder.encode(`${headerLine(now)}\n`));
      }
      while (next < rows.length) {
        const line = await exportTemplateLine(rows[next++]!.id);
        if (line === null) continue;
        count++;
        return controller.enqueue(encoder.encode(`${line}\n`));
      }
      controller.enqueue(encoder.encode(`${endLine(count)}\n`));
      controller.close();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Content-Disposition": `attachment; filename="templates-${now.toISOString().slice(0, 10)}-${rows.length}.jsonl"`,
      "Cache-Control": "no-store",
    },
  });
}

/** Import one template: the body is one line of an export file. ?update=1 allows replacing the template with the same address. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return fail(403, "Cross-site request rejected.");
  if (!(await getSuperAdmin())) return fail(403, "Super admin only.");
  const declared = Number(request.headers.get("content-length"));
  if (!Number.isFinite(declared) || declared <= 0) return fail(411, "Content-Length is required.");
  if (declared > MAX_ITEM_BYTES) return fail(413, "This template is too large.");
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return fail(400, "Not a line of an export file.");
  }
  const read = readTransferItem(raw);
  if (!read.ok) return fail(422, read.message);
  const r = await importTemplateItem(read.item, new URL(request.url).searchParams.get("update") === "1");
  if (!r.ok) return fail(r.status, r.message);
  revalidateTag(TEMPLATES_TAG, { expire: 0 });
  revalidatePath("/templates");
  revalidatePath("/doraadmin/templates");
  revalidatePath("/doraadmin/template-categories");
  revalidatePath(`/template/dieline/${read.item.id}`);
  return NextResponse.json({ ok: true, created: r.created }, { status: r.created ? 201 : 200 });
}

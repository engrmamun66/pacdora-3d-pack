import Link from "next/link";
import { redirect } from "next/navigation";
import { HeaderCheck, RowCheck } from "@/components/admin/bulk-select";
import { LastEditedRow } from "@/components/admin/last-edited-row";
import { PageHeader } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { Download, Plus } from "lucide-react";
import { TemplateBulk } from "@/components/admin/template-bulk";
import { TemplateFilters } from "@/components/admin/template-filters";
import { TemplateImportButton } from "@/components/admin/template-import-dialog";
import { TemplateRowActions } from "@/components/admin/template-row-actions";
import { svgDataUrl, tryThumbnail } from "@/lib/dieline-preview";
import { db } from "@/server/db";
import { requireSuperAdmin } from "@/server/admin";
import { getAdminPageSize } from "@/server/admin-page-size";
import { readPage } from "@/lib/admin-paging";
import { fmtDateTime } from "@/lib/format-date";
import { MAX_PRODUCT_IMAGES, productImageFiles } from "@/lib/product-images";
import { templateListWhere } from "@/lib/template-list-filter";
import { isPublicStatus, templateStatus, templateStatusLabel } from "@/lib/template-status";

export const metadata = { title: "Templates" };

/** Date and time on one line; `what` says which of the two dates it is. */
function When({ at, what, className = "" }: { at: Date; what: string; className?: string }) {
  const iso = at.toISOString();
  return <time dateTime={iso} title={`${what} ${fmtDateTime(iso)}`} className={`block ${className}`}>{fmtDateTime(iso)}</time>;
}

export default async function AdminTemplates({ searchParams }: PageProps<"/doraadmin/templates">) {
  await requireSuperAdmin();
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const { where, active, q, cat, source, status } = templateListWhere(str);
  const page = readPage(sp.page);
  const size = await getAdminPageSize();

  const [rows, total, exportable, cats, byStatus] = await Promise.all([
    db.template.findMany({
      where,
      // Newest first. The id is a slug, so sorting by it alone would be alphabetical; it only settles equal times.
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * size,
      take: size,
      select: {
        id: true, name: true, source: true, status: true, published: true, createdAt: true, updatedAt: true, generatorId: true, hasFold: true, splitPieces: true, defaultParameters: true, thumbnail: true, widthMm: true, heightMm: true, productImageKey: true, productImageKeys: true,
        categories: { select: { id: true, name: true, kind: true }, orderBy: [{ kind: "asc" }, { sortOrder: "asc" }] },
        _count: { select: { projects: true } },
      },
    }),
    db.template.count({ where }),
    db.template.count({ where: { AND: [where, { source: "svg" }] } }),
    db.templateCategory.findMany({ orderBy: [{ kind: "asc" }, { sortOrder: "asc" }], select: { id: true, name: true, kind: true } }),
    // For the numbers on the status buttons: the other filters count, the status chosen now does not.
    db.template.groupBy({ by: ["status"], where: templateListWhere((k) => (k === "status" ? "" : str(k))).where, _count: { _all: true } }),
  ]);
  const link = (p: number) => `/doraadmin/templates?${new URLSearchParams({ ...active, page: String(p) })}`;
  if (total > 0 && page > Math.ceil(total / size)) redirect(link(Math.ceil(total / size))); // the list got shorter, or a page has more rows now

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Templates"
        description={<>{total} {total === 1 ? "template" : "templates"}. Public address: <code className="rounded bg-muted px-1 py-0.5 text-xs">/template/dieline/&lt;slug&gt;</code></>}
        actions={
          <>
          <TemplateImportButton />
          {exportable > 0 ? (
            <a href={`/api/doraadmin/template-transfer?${new URLSearchParams(active)}`} download title="Download a file to import on another site" className="inline-flex h-9 items-center gap-1.5 rounded-lg border bg-card px-3.5 text-sm font-medium hover:bg-muted">
              <Download className="size-4" aria-hidden /> Export {Object.keys(active).length > 0 ? "matching" : "all"} ({exportable})
            </a>
          ) : null}
          <Link href="/doraadmin/templates/new" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground shadow-xs hover:bg-primary/90">
            <Plus className="size-4" aria-hidden /> Add template
          </Link>
          </>
        }
      />

      <TemplateFilters
        values={{ q, cat, source, status }}
        categories={cats}
        counts={Object.fromEntries(byStatus.map((g) => [g.status, g._count._all]))}
        total={byStatus.reduce((n, g) => n + g._count._all, 0)}
      />

      <TemplateBulk ids={rows.filter((t) => t.source === "svg").map((t) => t.id)} pages={<Pagination page={page} size={size} total={total} noun="templates" link={link} floating />}>
      {/* scroll-mb: what gets the focus by Tab is scrolled clear of the bars at the bottom of the window. */}
      <div className="overflow-x-auto rounded-xl border bg-card shadow-xs sm:[&_:is(a,button,input,select)]:scroll-mb-32">
        <table className="w-full text-left text-sm">
          <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="w-10 py-2.5 pr-0 pl-4"><HeaderCheck noun="templates" /></th>
              <th scope="col" className="px-4 py-2.5 font-medium"><span className="sr-only">Preview</span></th>
              <th scope="col" className="px-4 py-2.5 font-medium">Template</th>
              <th scope="col" className="px-4 py-2.5 font-medium" title={`Pictures of the 3D box captured for this template (product images), at most ${MAX_PRODUCT_IMAGES}`}>Captured images</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Categories</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Source</th>
              <th scope="col" className="px-4 py-2.5 font-medium" title="A box made of separate pieces, joined by hand">Split</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
              <th scope="col" className="px-4 py-2.5 font-medium whitespace-nowrap">Created<span className="block font-normal">Updated</span></th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const thumb = t.source === "svg" ? (t.thumbnail ? svgDataUrl(t.thumbnail) : null) : tryThumbnail(t.generatorId, t.defaultParameters);
              const pictures = productImageFiles(t).length;
              return (
                <LastEditedRow key={t.id} id={t.id} className="border-b transition-colors last:border-0 hover:bg-muted/40 has-[[data-row-check]:checked]:bg-muted/60">
                  <td className="py-3 pr-0 pl-4">{t.source === "svg" ? <RowCheck id={t.id} name={t.name} /> : null}</td>
                  <td className="px-4 py-3">
                    <div className="grid h-14 w-20 place-items-center overflow-hidden rounded-md border bg-white">
                      {thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL
                        <img src={thumb} alt="" className="max-h-full max-w-full" />
                      ) : (
                        <span className="text-[10px] text-muted-foreground">no preview</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium">{t.name}</p>
                    <p className="font-mono text-xs text-muted-foreground">{t.id}</p>
                    {t.widthMm ? <p className="text-xs text-muted-foreground">{t.widthMm.toFixed(0)} × {t.heightMm?.toFixed(0)} mm sheet</p> : null}
                  </td>
                  <td className="px-4 py-3 text-xs tabular-nums">{pictures > 0 ? <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300">{pictures}</span> : <span className="text-muted-foreground">0</span>}</td>
                  <td className="px-4 py-3">
                    <div className="flex max-w-64 flex-wrap gap-1">
                      {t.categories.length ? t.categories.map((c) => <span key={c.id} className="rounded-full bg-muted px-2 py-0.5 text-xs" title={c.kind === "use" ? "By uses" : "By models"}>{c.name}</span>) : <span className="text-xs text-amber-700">No category</span>}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs">{t.source === "svg" ? "Imported SVG" : "Built-in"}</td>
                  <td className="px-4 py-3 text-xs whitespace-nowrap">{t.splitPieces > 0 ? <span className="rounded-full bg-violet-100 px-2 py-0.5 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300">{t.splitPieces} pieces</span> : <span className="text-muted-foreground">No</span>}</td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs ${isPublicStatus(templateStatus(t.status)) ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>{templateStatusLabel(t.status)}</span></td>
                  <td className="px-4 py-3 whitespace-nowrap text-xs tabular-nums"><When at={t.createdAt} what="Created" /><When at={t.updatedAt} what="Updated" className="mt-0.5 text-muted-foreground" /></td>
                  <td className="px-4 py-3"><TemplateRowActions slug={t.id} name={t.name} source={t.source} status={templateStatus(t.status)} has3d={t.source === "builtin" || t.hasFold || t.splitPieces > 0} dev={str("dev") === "true"} /></td>
                </LastEditedRow>
              );
            })}
            {rows.length === 0 ? <tr><td colSpan={10} className="px-3 py-8 text-center text-muted-foreground">No templates match.</td></tr> : null}
          </tbody>
        </table>
      </div>
      </TemplateBulk>
    </div>
  );
}

/** Reads the signed-in session, so it cannot be part of a static shell. */
export const instant = false;

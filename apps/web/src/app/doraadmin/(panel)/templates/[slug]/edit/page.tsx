import { PageHeader } from "@/components/admin/page-header";
import { notFound } from "next/navigation";
import { getGenerator, type FoldSetup } from "@packaging/dieline-engine";
import type { DielinePiece, ImportedDieline, Role } from "@packaging/svg-import";
import { TemplateEditor } from "@/components/templates-admin/template-wizard";
import { db } from "@/server/db";
import { requireSuperAdmin } from "@/server/admin";
import { readBoxMaterial } from "@/lib/box-material";
import { readViewSettings } from "@/lib/view-settings";
import { readTemplateWindows } from "@/lib/template-windows";
import { templateStatus } from "@/lib/template-status";
import { getWatermark, readSvgColors } from "@/server/site-settings";

export const metadata = { title: "Edit template" };

export default async function EditTemplatePage({ params }: PageProps<"/doraadmin/templates/[slug]/edit">) {
  const admin = await requireSuperAdmin();
  const { slug } = await params;
  if (slug.length > 80) notFound();
  const [t, categories] = await Promise.all([
    db.template.findUnique({ where: { id: slug }, select: { id: true, name: true, description: true, sourceUrl: true, status: true, published: true, sortOrder: true, defaultThickness: true, generatorId: true, backgroundKey: true, viewSettings: true, windows: true, updatedAt: true, source: true, geometry: true, categories: { select: { id: true } } } }),
    db.templateCategory.findMany({ orderBy: [{ kind: "asc" }, { sortOrder: "asc" }, { name: "asc" }], select: { id: true, kind: true, slug: true, name: true } }),
  ]);
  if (!t) notFound();
  const g = t.source === "svg" ? (t.geometry as unknown as { dieline: ImportedDieline; full?: ImportedDieline; excluded?: number[]; roles: Record<string, Role>; options: { unit: "auto" | "mm" | "cm" | "in" | "pt" | "px"; scale: number; pxPerInch: number }; fold?: FoldSetup | null; referenceStyles?: string[]; pieces?: DielinePiece[]; assembly?: FoldSetup; boxMaterial?: unknown } | null) : null;
  // Built-in templates whose generator has a board thickness get a "Default material" field.
  const thicknessParam = t.source === "builtin" ? getGenerator(t.generatorId).params.find((q) => q.key === "thickness") : undefined;
  const material = thicknessParam && thicknessParam.kind === "number" ? { min: thicknessParam.min, max: thicknessParam.max, value: t.defaultThickness } : null;
  const [{ settings: svgColors }, watermark] = await Promise.all([readSvgColors(), getWatermark(admin)]);
  return (
    <div className="flex flex-col gap-6">
      {/* Opened over the template list (template-edit-modal.tsx), the window has the name in its own bar. */}
      <div className="group-data-framed/shell:hidden">
        <PageHeader
          title={`Edit ${t.name}`}
          description={t.source === "builtin" ? "Built-in parametric template: you can change its name, description, categories, order, default material, background image and visibility. Its shape comes from the dieline generator in code." : undefined}
        />
      </div>
      <TemplateEditor
        svgColors={svgColors}
        watermark={watermark}
        version={t.updatedAt.getTime()}
        categories={categories.map((c) => ({ id: c.id, kind: c.kind as "use" | "model", slug: c.slug, name: c.name }))}
        initial={{
          slug: t.id,
          name: t.name,
          description: t.description,
          sourceUrl: t.sourceUrl ?? "",
          status: templateStatus(t.status),
          sortOrder: t.sortOrder,
          backgroundUrl: t.backgroundKey ? `/api/templates/${encodeURIComponent(t.id)}/background?v=${encodeURIComponent(t.backgroundKey.slice("templates/".length, -4))}` : null,
          categoryIds: t.categories.map((c) => c.id),
          source: t.source === "svg" ? "svg" : "builtin",
          dieline: g?.full ?? g?.dieline ?? null,
          excluded: g?.excluded ?? [],
          roles: g?.roles ?? {},
          options: g?.options ?? { unit: "px", scale: 1, pxPerInch: 96 },
          fold: g?.fold ?? null,
          referenceStyles: g?.referenceStyles ?? [],
          pieces: g?.pieces ?? null,
          assembly: g?.assembly ?? null,
          boxMaterial: readBoxMaterial(g?.boxMaterial),
          material,
          view: readViewSettings(t.viewSettings),
          windows: readTemplateWindows(t.windows),
        }}
      />
    </div>
  );
}

/** Reads the signed-in session, so it cannot be part of a static shell. */
export const instant = false;

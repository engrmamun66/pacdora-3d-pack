import { isTemplateStatus } from "@/lib/template-status";

/** The filters of the admin's template list, read from its address. The list and "Export" use the same ones. */
export function templateListWhere(get: (key: string) => string) {
  const q = get("q").trim().slice(0, 100);
  const cat = get("cat").slice(0, 60);
  const source = ["builtin", "svg", "split"].includes(get("source")) ? get("source") : "";
  const status = isTemplateStatus(get("status")) ? get("status") : "";
  const where = {
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { id: { contains: q, mode: "insensitive" as const } }] } : {}),
    ...(cat ? { categories: { some: { id: cat } } } : {}),
    ...(source === "split" ? { splitPieces: { gt: 0 } } : source ? { source } : {}),
    ...(status ? { status } : {}),
  };
  /** The filters that are on, for links that keep them. */
  const active: Record<string, string> = { ...(q ? { q } : {}), ...(cat ? { cat } : {}), ...(source ? { source } : {}), ...(status ? { status } : {}) };
  return { where, active, q, cat, source, status };
}

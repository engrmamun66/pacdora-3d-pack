import { templateStatusConfig } from "@/config/template-statuses";

/** Where an admin's template is in its workflow. Names live in config/template-statuses.ts. The ones marked `public` there are shown to customers. */
export const TEMPLATE_STATUSES = templateStatusConfig;

export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number]["value"];

export const TEMPLATE_STATUS_VALUES = TEMPLATE_STATUSES.map((s) => s.value) as [TemplateStatus, ...TemplateStatus[]];

export function isTemplateStatus(v: unknown): v is TemplateStatus {
  return typeof v === "string" && (TEMPLATE_STATUS_VALUES as string[]).includes(v);
}

/** Statuses that no longer exist and what they became. A template file exported earlier (or by a site not updated yet) can still have them. */
const RETIRED = new Map<unknown, TemplateStatus>([["step-1", "published"], ["step-2", "published"]]);

/** A stored or imported value with a retired status replaced by the one it became; anything else is given back as it is. */
export const withoutRetired = (v: unknown): unknown => RETIRED.get(v) ?? v;

/** Unknown stored values read as draft, so a bad row is never shown to customers. */
export function templateStatus(v: unknown): TemplateStatus {
  const now = withoutRetired(v);
  return isTemplateStatus(now) ? now : "draft";
}

export function templateStatusLabel(v: unknown): string {
  return TEMPLATE_STATUSES.find((s) => s.value === templateStatus(v))!.label;
}

/** Customers see a template when its status is marked public in config/template-statuses.ts (all but Draft and Hide). */
export function isPublicStatus(v: TemplateStatus): boolean {
  return TEMPLATE_STATUSES.some((s) => s.value === v && s.public);
}

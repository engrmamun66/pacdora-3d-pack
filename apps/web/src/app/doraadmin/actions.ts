"use server";

import { revalidatePath, updateTag } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/server/auth";
import { db } from "@/server/db";
import { SUPERADMIN, requireSuperAdmin } from "@/server/admin";
import { HERO_TAG, listHeroTemplateChoices } from "@/server/site-settings";
import { heroSettingsSchema } from "@/lib/hero-settings";
import { svgColorSchema } from "@/lib/svg-colors";
import { DEFAULT_SEO, seoSettingsSchema } from "@/lib/seo-settings";
import { SEO_TAG } from "@/server/seo-settings";
import { watermarkSchema } from "@/lib/watermark-settings";
import { sceneBackdropsSchema } from "@/lib/scene-backdrop";
import { SCENE_BACKDROP_KEY, SCENE_BACKDROP_TAG } from "@/server/scene-backdrop";
import { sceneToolsSchema } from "@/lib/scene-tools";
import { SCENE_TOOLS_KEY, SCENE_TOOLS_TAG } from "@/server/scene-tools";
import { paperChoiceSchema } from "@/lib/paper-patterns";
import { PAPER_PATTERNS_KEY, PAPER_PATTERNS_TAG } from "@/server/paper-patterns";
import { SITE_TITLE_MAX } from "@/lib/site-identity";
import { IDENTITY_TAG, readSiteIdentity, writeSiteIdentity } from "@/server/site-identity";

/**
 * Called by the admin login form right after a normal email/password sign-in.
 * Only a super admin may stay signed in here: anyone else is signed out again,
 * so the admin login cannot be used to probe which accounts are admins.
 */
export async function confirmAdminSession(): Promise<boolean> {
  const h = await headers();
  const session = await auth.api.getSession({ headers: h });
  if (!session) return false;
  const user = await db.user.findUnique({ where: { id: session.user.id }, select: { role: true, banned: true, emailVerified: true } });
  if (user && user.role === SUPERADMIN && !user.banned && user.emailVerified) return true;
  await auth.api.signOut({ headers: h });
  return false;
}

const banSchema = z.object({
  userId: z.string().min(1).max(100),
  ban: z.enum(["0", "1"]),
  reason: z.string().trim().max(200).optional(),
});

export type AdminActionResult = { ok: boolean; message: string };

/** Suspend or restore a client account. Super admins cannot be suspended here. */
export async function setBanned(formData: FormData): Promise<AdminActionResult> {
  const admin = await requireSuperAdmin();
  const parsed = banSchema.safeParse({
    userId: formData.get("userId"),
    ban: formData.get("ban"),
    reason: (formData.get("reason") as string | null) || undefined,
  });
  if (!parsed.success) return { ok: false, message: "Invalid request." };
  const { userId, ban, reason } = parsed.data;
  if (userId === admin.id) return { ok: false, message: "You cannot suspend your own account." };
  const target = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!target) return { ok: false, message: "User not found." };
  if (target.role === SUPERADMIN) return { ok: false, message: "Super admins cannot be suspended here." };

  if (ban === "1") {
    // Flag and end every session in one transaction: nobody stays signed in.
    await db.$transaction([
      db.user.update({ where: { id: userId }, data: { banned: true, bannedAt: new Date(), banReason: reason ?? null } }),
      db.session.deleteMany({ where: { userId } }),
    ]);
  } else {
    await db.user.update({ where: { id: userId }, data: { banned: false, bannedAt: null, banReason: null } });
  }
  revalidatePath("/doraadmin/users");
  revalidatePath("/doraadmin");
  return { ok: true, message: ban === "1" ? "User suspended and signed out everywhere." : "User restored." };
}

/** Save the home page hero options. Validated again here: never trust the form. */
export async function saveHeroSettings(value: unknown): Promise<{ ok: boolean; message: string }> {
  const admin = await requireSuperAdmin();
  const parsed = heroSettingsSchema.safeParse(value);
  if (!parsed.success) return { ok: false, message: "Please choose a position and a colour like #1a2b3c." };
  if (parsed.data.templateId && !(await listHeroTemplateChoices()).some((t) => t.id === parsed.data.templateId)) {
    return { ok: false, message: "That template cannot be shown on the home page. Choose a template that is on the public site (not Draft or Hide) and has a 3D view." };
  }
  await db.siteSetting.upsert({
    where: { key: "hero" },
    create: { key: "hero", value: parsed.data, updatedById: admin.id },
    update: { value: parsed.data, updatedById: admin.id },
  });
  updateTag(HERO_TAG); // the home page shows the change on the next visit
  return { ok: true, message: "Saved. The home page now uses these settings." };
}

export type SvgColorsFormState = { ok: boolean; message: string | null };

/** Save which colours mean Cut, Fold, Bleed, Guide and Ignore when an SVG dieline is imported. */
export async function saveSvgColors(_prev: SvgColorsFormState, formData: FormData): Promise<SvgColorsFormState> {
  const admin = await requireSuperAdmin();
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("colors") ?? ""));
  } catch {
    return { ok: false, message: "Could not read the colours. Reload the page and try again." };
  }
  const parsed = svgColorSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Colours must look like #1a2b3c." };
  await db.siteSetting.upsert({
    where: { key: "svg-colors" },
    create: { key: "svg-colors", value: parsed.data, updatedById: admin.id },
    update: { value: parsed.data, updatedById: admin.id },
  });
  revalidatePath("/doraadmin/templates", "layout");
  return { ok: true, message: "Saved. New SVG imports use these colours." };
}

export type WatermarkFormState = { ok: boolean; message: string | null };

/** Save the watermark drawn inside the cut area of the dieline sheet. */
export async function saveWatermark(_prev: WatermarkFormState, formData: FormData): Promise<WatermarkFormState> {
  const admin = await requireSuperAdmin();
  const field = (k: string) => String(formData.get(k) ?? "");
  const parsed = watermarkSchema.safeParse({
    enabled: field("enabled") === "on",
    text: field("text"),
    textColor: field("textColor"),
    lineColor: field("lineColor"),
    fontSize: Number(field("fontSize")),
    lineWidth: Number(field("lineWidth")),
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the watermark settings." };
  await db.siteSetting.upsert({
    where: { key: "watermark" },
    create: { key: "watermark", value: parsed.data, updatedById: admin.id },
    update: { value: parsed.data, updatedById: admin.id },
  });
  revalidatePath("/template", "layout"); // dieline pages are server rendered with the text
  revalidatePath("/projects", "layout");
  return { ok: true, message: parsed.data.enabled ? "Saved. Dieline sheets now show this watermark." : "Saved. Dieline sheets show no watermark." };
}

/** Save the light and the dark background of the 3D views (Settings > 3D view). */
export async function saveSceneBackdrops(value: unknown): Promise<{ ok: boolean; message: string }> {
  const admin = await requireSuperAdmin();
  const parsed = sceneBackdropsSchema.safeParse(value);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the colours." };
  await db.siteSetting.upsert({
    where: { key: SCENE_BACKDROP_KEY },
    create: { key: SCENE_BACKDROP_KEY, value: parsed.data, updatedById: admin.id },
    update: { value: parsed.data, updatedById: admin.id },
  });
  updateTag(SCENE_BACKDROP_TAG);
  revalidatePath("/", "layout"); // the colours are on the <html> of every page
  return { ok: true, message: "Saved. Every 3D view now has these backgrounds." };
}

/** Save the tools and the shadow of the 3D views (Settings > 3D view > Shadow & tools). */
export async function saveSceneTools(value: unknown): Promise<{ ok: boolean; message: string }> {
  const admin = await requireSuperAdmin();
  const parsed = sceneToolsSchema.safeParse(value);
  if (!parsed.success) return { ok: false, message: "These settings cannot be used. Reload the page and try again." };
  const stored = JSON.parse(JSON.stringify(parsed.data));
  await db.siteSetting.upsert({
    where: { key: SCENE_TOOLS_KEY },
    create: { key: SCENE_TOOLS_KEY, value: stored, updatedById: admin.id },
    update: { value: stored, updatedById: admin.id },
  });
  updateTag(SCENE_TOOLS_TAG);
  revalidatePath("/", "layout"); // the settings are given to every page by the root layout
  return { ok: true, message: "Saved. The 3D views open like this now." };
}

/** Save which paper pattern each board family shows in 3D (Settings > Paper patterns). */
export async function savePaperPatterns(value: unknown): Promise<{ ok: boolean; message: string }> {
  const admin = await requireSuperAdmin();
  const parsed = paperChoiceSchema.safeParse(value);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Pick a pattern from the list." };
  await db.siteSetting.upsert({
    where: { key: PAPER_PATTERNS_KEY },
    create: { key: PAPER_PATTERNS_KEY, value: parsed.data, updatedById: admin.id },
    update: { value: parsed.data, updatedById: admin.id },
  });
  updateTag(PAPER_PATTERNS_TAG);
  revalidatePath("/", "layout"); // the choice is given to every page by the root layout
  return { ok: true, message: "Saved. Every 3D view now shows these papers." };
}

export type IdentityFormState = { ok: boolean; message: string | null };

/** Save the site title. An empty field goes back to the built-in name. The logo and favicon are uploaded by /api/doraadmin/site-identity. */
export async function saveSiteTitle(_prev: IdentityFormState, formData: FormData): Promise<IdentityFormState> {
  const admin = await requireSuperAdmin();
  const raw = formData.get("title");
  if (typeof raw !== "string") return { ok: false, message: "Enter a site title." };
  const title = raw.trim().replace(/\s+/g, " ");
  if (title.length > SITE_TITLE_MAX) return { ok: false, message: `The title can have at most ${SITE_TITLE_MAX} characters.` };
  const { identity } = await readSiteIdentity();
  await writeSiteIdentity({ ...identity, title: title || null }, admin.id);
  updateTag(IDENTITY_TAG);
  revalidatePath("/", "layout"); // the tab title is part of every page
  return { ok: true, message: title ? "Saved. The site now uses this title." : "Saved. The site uses its default title." };
}

export type SeoActionResult = { ok: boolean; message: string };

/** Save the SEO data (Settings > SEO). Checked again here: lengths, list sizes and every address. */
export async function saveSeoSettings(value: unknown): Promise<SeoActionResult> {
  const admin = await requireSuperAdmin();
  const parsed = seoSettingsSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return { ok: false, message: `${issue.message}${issue.path.length ? ` (${issue.path.join(" > ")})` : ""}` };
  }
  await db.siteSetting.upsert({
    where: { key: "seo" },
    create: { key: "seo", value: parsed.data, updatedById: admin.id },
    update: { value: parsed.data, updatedById: admin.id },
  });
  updateTag(SEO_TAG);
  revalidatePath("/doraadmin/settings/seo");
  return { ok: true, message: "SEO data saved. The site uses it now." };
}

/** Put the SEO data back to the built-in starting data. */
export async function resetSeoSettings(): Promise<SeoActionResult> {
  const admin = await requireSuperAdmin();
  await db.siteSetting.upsert({
    where: { key: "seo" },
    create: { key: "seo", value: DEFAULT_SEO, updatedById: admin.id },
    update: { value: DEFAULT_SEO, updatedById: admin.id },
  });
  updateTag(SEO_TAG);
  revalidatePath("/doraadmin/settings/seo");
  return { ok: true, message: "Back to the built-in SEO data." };
}

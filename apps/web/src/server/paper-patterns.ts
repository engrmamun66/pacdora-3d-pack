import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { db } from "./db";
import { DEFAULT_PAPER_CHOICE, parsePaperChoice, type PaperChoice } from "@/lib/paper-patterns";

export const PAPER_PATTERNS_TAG = "paper-patterns";
export const PAPER_PATTERNS_KEY = "paper-patterns";

/**
 * The paper pattern of each board family (Settings > Paper patterns). Part of every page, so it is cached: refreshed within a
 * minute, or at once when an admin saves. If the database cannot be read the originals are used, so no page breaks.
 */
export async function getPaperChoice(): Promise<PaperChoice> {
  "use cache";
  cacheTag(PAPER_PATTERNS_TAG);
  cacheLife({ stale: 30, revalidate: 60, expire: 3600 });
  try {
    const row = await db.siteSetting.findUnique({ where: { key: PAPER_PATTERNS_KEY }, select: { value: true } });
    return row ? parsePaperChoice(row.value) : DEFAULT_PAPER_CHOICE;
  } catch {
    return DEFAULT_PAPER_CHOICE;
  }
}

/** Uncached read for the admin form (always the stored value). */
export async function readPaperChoice(): Promise<{ choice: PaperChoice; updatedAt: Date | null }> {
  const row = await db.siteSetting.findUnique({ where: { key: PAPER_PATTERNS_KEY }, select: { value: true, updatedAt: true } });
  return { choice: row ? parsePaperChoice(row.value) : DEFAULT_PAPER_CHOICE, updatedAt: row?.updatedAt ?? null };
}

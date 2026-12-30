/** Paging of the admin lists: how many rows a page has, and which page numbers the bar under a list shows. */

export const PAGE_SIZES = [20, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

/** Page numbers shown side by side. */
export const PAGE_NUMBERS = 10;

/** The size as it was kept (a cookie) or sent; anything else gives the smallest one. */
export const readPageSize = (raw: unknown): PageSize => PAGE_SIZES.find((n) => String(n) === String(raw)) ?? PAGE_SIZES[0];

/** The page number in an address, 1 when there is none. */
export const readPage = (raw: unknown): number => Math.min(10_000, Math.max(1, Math.floor(Number(typeof raw === "string" && raw ? raw : "1")) || 1));

export interface PageWindow {
  /** The numbers side by side: 1 to 10 first, then the open page stays near the middle. */
  numbers: number[];
  /** The first and the last page, when the numbers do not reach them; null = they do. */
  first: number | null;
  last: number | null;
}

export function pageWindow(page: number, pages: number, count = PAGE_NUMBERS): PageWindow {
  const start = Math.max(1, Math.min(page - Math.floor(count / 2), pages - count + 1));
  const numbers = Array.from({ length: Math.min(count, pages) }, (_, i) => start + i);
  const end = numbers.at(-1) ?? 1;
  return { numbers, first: start > 1 ? 1 : null, last: end < pages ? pages : null };
}

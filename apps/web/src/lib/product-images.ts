import { z } from "zod";

/** The product images of a template: pictures of the folded box, kept as "templates/<id>.png" files. One of them is the main one. */

/** At most this many per template. They all travel in one request when templates are exported and imported (see MAX_ITEM_BYTES). */
export const MAX_PRODUCT_IMAGES = 8;

/**
 * How large the artwork on the box is for the product images (`Template.productArtworkScale`): 1 = it covers the whole sheet once,
 * smaller = it repeats, larger = less of it is seen.
 */
export const ARTWORK_SCALE = { min: 0.2, max: 2, step: 0.05 } as const;
/** How far it can be moved over the box (`productArtworkX`, `productArtworkY`), in shares of its own size there: every part of it can come to every place. */
export const ARTWORK_MOVE = { min: -1, max: 1, step: 0.005 } as const;

/** How the artwork lies on the box: its size, and how far it is moved to the right and down of the flat sheet. */
export interface ArtworkFit {
  scale: number;
  x: number;
  y: number;
}
/** As a picture starts: once over the whole sheet, in the middle. */
export const NORMAL_FIT: Readonly<ArtworkFit> = { scale: 1, x: 0, y: 0 };
export const sameFit = (a: Readonly<ArtworkFit>, b: Readonly<ArtworkFit>): boolean => a.scale === b.scale && a.x === b.x && a.y === b.y;
export const artworkFitSchema = z.object({
  scale: z.number().min(ARTWORK_SCALE.min).max(ARTWORK_SCALE.max),
  x: z.number().min(ARTWORK_MOVE.min).max(ARTWORK_MOVE.max),
  y: z.number().min(ARTWORK_MOVE.min).max(ARTWORK_MOVE.max),
});

/** The columns of a template row that hold them. */
export interface ProductImageColumns {
  /** The main one, null = no pictures. */
  productImageKey: string | null;
  /** All of them in the order they were added. */
  productImageKeys: string[];
}

/** All files in the order they were added: the order the admin sees. A main one missing from the list still counts. */
export const productImageFiles = ({ productImageKey: main, productImageKeys: all }: Readonly<ProductImageColumns>): string[] => (main && !all.includes(main) ? [main, ...all] : [...all]);

/** The same files with the main one first: the order clients see. */
export function shownProductImages(t: Readonly<ProductImageColumns>): string[] {
  const all = productImageFiles(t);
  return t.productImageKey ? [t.productImageKey, ...all.filter((k) => k !== t.productImageKey)] : all;
}

/** The id of a picture, as it is in addresses. */
export const productImageId = (key: string): string => key.slice("templates/".length, -".png".length);

/** The address changes with the file, so a browser can keep a picture for good. */
export const productImageUrl = (slug: string, key: string): string => `/api/templates/${slug}/product-image?v=${productImageId(key)}`;

export interface ProductImage {
  id: string;
  url: string;
  main: boolean;
}

/** The list for the admin. */
export const productImages = (slug: string, t: Readonly<ProductImageColumns>): ProductImage[] =>
  productImageFiles(t).map((key) => ({ id: productImageId(key), url: productImageUrl(slug, key), main: key === t.productImageKey }));

export type ProductImageChange = { kind: "add"; key: string } | { kind: "replace"; id: string; key: string } | { kind: "main"; id: string } | { kind: "remove"; id: string };

/** The columns after a change, and the files nothing uses any more. A string = why it cannot be done. */
export function changeProductImages(t: Readonly<ProductImageColumns>, change: ProductImageChange): { columns: ProductImageColumns; dropped: string[] } | string {
  const all = productImageFiles(t);
  /** Without a main picture the first one becomes it. */
  const result = (keys: string[], main: string | null, dropped: string[] = []) => ({ columns: { productImageKey: main ?? keys[0] ?? null, productImageKeys: keys }, dropped });
  if (change.kind === "add") return all.length >= MAX_PRODUCT_IMAGES ? `At most ${MAX_PRODUCT_IMAGES} product images per template. Delete one first.` : result([...all, change.key], t.productImageKey);
  const old = all.find((k) => productImageId(k) === change.id);
  if (old === undefined) return "That picture is no longer there. Reload the page.";
  const wasMain = old === t.productImageKey;
  if (change.kind === "main") return result(all, old);
  if (change.kind === "remove") return result(all.filter((k) => k !== old), wasMain ? null : t.productImageKey, [old]);
  return result(all.map((k) => (k === old ? change.key : k)), wasMain ? change.key : t.productImageKey, [old]);
}

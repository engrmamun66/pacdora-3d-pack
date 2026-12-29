/**
 * The pages a dieline page can be opened from, and the way back to them. The whole address is kept (page number, search,
 * filters), so the breadcrumb returns to the exact list the visitor left.
 */
export interface CameFrom {
  /** Path and query on this site. */
  href: string;
  /** The breadcrumb text. */
  label: string;
  /** The page number of the list, when it is not the first. */
  page: number | null;
}

const MAX_LENGTH = 2000;

function labelOf(path: string, query: URLSearchParams): string | null {
  if (path === "/templates" || path === "/doraadmin/templates") return "Templates";
  if (/^\/doraadmin\/templates\/[^/]+\/edit$/.test(path)) return "Edit template";
  if (path === "/my-dashboard") return query.get("tab") === "templates" ? "My templates" : "My dashboard";
  if (/^\/my-dashboard\/orders\/[^/]+$/.test(path)) return "Order";
  if (/^\/dielines\/[^/]+$/.test(path)) return "Dieline details";
  return null;
}

/**
 * Reads an address (a path, or a full one such as the referrer). Null when it is not one of the pages above or belongs to
 * another site, so a kept or received address can never send the visitor somewhere else.
 */
export function readCameFrom(address: string | null | undefined, site = "http://localhost"): CameFrom | null {
  if (!address || address.length > MAX_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(address, site);
  } catch {
    return null;
  }
  if (url.origin !== site) return null;
  const label = labelOf(url.pathname, url.searchParams);
  if (!label) return null;
  const page = Number(url.searchParams.get("page"));
  return { href: url.pathname + url.search, label, page: Number.isInteger(page) && page > 1 ? page : null };
}

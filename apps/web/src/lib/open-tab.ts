/**
 * The open tab of the 3D fold editor of a template, kept in sessionStorage: it is still open when the editor is built again after a
 * save, and when the page is loaded again. If storage is blocked, the first tab opens.
 */
const key = (slug: string) => `fold-editor-tab:${slug}`;

export function readOpenTab(slug: string | undefined): number {
  if (!slug) return 0;
  try {
    const n = Number(sessionStorage.getItem(key(slug)));
    return Number.isInteger(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function keepOpenTab(slug: string, tab: number): void {
  try {
    sessionStorage.setItem(key(slug), String(tab));
  } catch {
    /* blocked: not kept */
  }
}

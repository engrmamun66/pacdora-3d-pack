// Pure helpers shared by the service worker (and testable in Node).

const SEPARATORS = /\s*[\u0000-\u001f\u007f<>:"/\\|?*]+\s*/g;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
const MAX_NAME_BYTES = 180; // file systems allow 255 bytes; keep room for " (1).svg"

export function truncateBytes(text, max) {
  const enc = new TextEncoder();
  if (enc.encode(text).length <= max) return text;
  let out = "";
  for (const ch of text) {
    if (enc.encode(out + ch).length > max) break;
    out += ch;
  }
  return out;
}

/** "https://x/dielines-detail/custom-box-150010?a=1" -> "Custom Box 150010" (same look as a page title). */
export function titleFromUrl(url) {
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop() || new URL(url).hostname;
    return decodeURIComponent(last)
      .replace(/\.(html?|php|aspx?)$/i, "")
      .replace(/[-_+]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/(^|\s)(\p{L})/gu, (_, sp, ch) => sp + ch.toUpperCase());
  } catch {
    return "";
  }
}

/**
 * The number at the very end of the name is re-coded in place, every digit d becoming d + 2 (so 0 = 2, 1 = 3, ... 8 = 10, 9 = 11):
 * "Tray Dieline 100010" -> "Tray Dieline 322232". Matches the names of the files already renamed by hand.
 */
export function recodeEndNumber(name) {
  const m = /^(.*\S[\s-]+)(\d+)$/.exec(name);
  if (!m) return name;
  return m[1] + [...m[2]].map((d) => Number(d) + 2).join("");
}

/** True when title and URL both end in a number and the numbers differ: the page shows the title of another page. */
export function isOtherPagesTitle(title, url) {
  const end = (s) => /(?:^|\D)(\d+)$/.exec(String(s || "").trim())?.[1];
  const [a, b] = [end(title), end(titleFromUrl(url))];
  return !!a && !!b && a !== b;
}

/** "Gable Box | Site 12" -> "Gable Box - Site 34.svg". Falls back to the URL, then to a number. */
export function fileNameFromTitle(title, url, index) {
  const clean = (s) =>
    String(s || "")
      .replace(SEPARATORS, " - ") // "A | B" -> "A - B"
      .replace(/\s+/g, " ")
      .replace(/(?: -)+ /g, " - ") // "? \"" gave two separators in a row
      .replace(/^[\s.-]+|[\s.-]+$/g, "");
  let base = clean(title) || clean(titleFromUrl(url));
  base = base ? recodeEndNumber(base) : `page-${index + 1}`;
  base = truncateBytes(base, MAX_NAME_BYTES).replace(/[\s.]+$/g, "");
  if (RESERVED.test(base)) base += "_";
  return `${base}.svg`;
}

/** outerHTML of an inline <svg> often has no xmlns when the app never wrote one; add it so the file opens alone. */
export function withSvgNamespace(markup) {
  const text = String(markup).trim();
  const m = /^<svg\b[^>]*>/i.exec(text);
  if (!m) return text;
  let tag = m[0];
  const add = [];
  if (!/\sxmlns\s*=/.test(tag)) add.push('xmlns="http://www.w3.org/2000/svg"');
  if (/\bxlink:/.test(text) && !/\sxmlns:xlink\s*=/.test(tag)) {
    add.push('xmlns:xlink="http://www.w3.org/1999/xlink"');
  }
  if (!add.length) return text;
  tag = tag.replace(/^<svg\b/i, `<svg ${add.join(" ")}`);
  return tag + text.slice(m[0].length);
}

/** base64 data URL from UTF-8 bytes (no size limit check here). */
export function toDataUrl(bytes) {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return "data:image/svg+xml;base64," + btoa(bin);
}

// ---------- port of .claude/skills/fix-svg/scripts/fix_svg.py (keep the two in step) ----------
const ATTRS = `(?:"[^"]*"|'[^']*'|[^'">])*?`;
const IMAGE = new RegExp(`<image(?=[\\s/>])${ATTRS}(?:/>|>(?:(?:(?!<image[\\s/>]).)*?</image\\s*>)?)`, "gs");
const VOID = new RegExp(`<(input|br|hr|img)(?=[\\s/>])(${ATTRS})\\s*/?>`, "gs");
const VOID_END = /<\/(?:input|br|hr|img)\s*>/g;
const CSS_VAR = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+?)\s*)?\)/g;
const COLORS = { "--primary-color": "#731eff", "--secondary-background-active": "#f1e8ff" };

/** Remove <image>, close <input>/<br>/<hr>/<img>, replace var(--x) colours, &nbsp; -> &#160;. */
export function fixSvg(text) {
  const counts = {};
  let n = 0;
  text = text.replace(IMAGE, () => (n++, ""));
  counts["image removed"] = n;

  let closed = 0;
  text = text.replace(VOID, (all, tag, attrs) => {
    if (all.endsWith("/>")) return all;
    closed++;
    return `<${tag}${attrs.trimEnd()} />`;
  });
  text = text.replace(VOID_END, "");
  counts["tags closed"] = closed;

  let replaced = 0;
  text = text.replace(CSS_VAR, (all, name, fallback) => {
    const value = COLORS[name] || fallback;
    if (!value) return all;
    replaced++;
    return value;
  });
  counts["css vars replaced"] = replaced;

  n = 0;
  text = text.replace(/&nbsp;/g, () => (n++, "&#160;"));
  counts["&nbsp; replaced"] = n;
  return { text, counts };
}

export function describeFix(counts) {
  return Object.entries(counts).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(", ");
}

/** Saved list items are {url, done}. Older versions stored plain strings. */
export function normalizeUrls(list) {
  const out = [];
  const seen = new Set();
  for (const it of Array.isArray(list) ? list : []) {
    const url = String(typeof it === "string" ? it : it?.url || "").trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ url, done: typeof it === "object" && !!it.done });
  }
  return out;
}

/** "94, 102,350" -> {numbers: [94, 102, 350], bad: []}: each number once, in the order typed. `bad` = the parts that are not a Sr number. */
export function parseSrList(text) {
  const numbers = new Set();
  const bad = [];
  for (const part of String(text || "").split(/[\s,]+/).filter(Boolean)) {
    if (/^\d+$/.test(part) && Number(part) >= 1) numbers.add(Number(part));
    else bad.push(part);
  }
  return { numbers: [...numbers], bad };
}

/**
 * CSV of the saved list, Sr as shown in the popup (oldest = 1): sr,url,downloaded. Quotes only where a value needs them.
 * With `onlyPending` just the rows that are not downloaded; they keep their Sr.
 */
export function urlsToCsv(list, onlyPending = false) {
  const cell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = normalizeUrls(list)
    .map((x, i) => ({ ...x, sr: i + 1 }))
    .filter((x) => !onlyPending || !x.done)
    .map((x) => [String(x.sr), x.url, x.done ? "yes" : "no"].map(cell).join(","));
  return ["sr,url,downloaded", ...rows].join("\r\n") + "\r\n";
}

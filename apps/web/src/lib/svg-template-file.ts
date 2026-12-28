import { slugify } from "./slug";
import { templateNameFromFile } from "./template-name";

/** One row of docs/svg-templates-mapping.md. */
export interface MappedFile {
  /** Serial number in the mapping. */
  sr: number;
  imported: boolean;
  /** File name in assets/svg-templates. */
  file: string;
  url: string;
  /** Main category first. */
  categories: MappedCategory[];
}

export interface MappedCategory {
  kind: "use" | "model";
  slug: string;
  name: string;
}

const cells = (line: string) => line.split("|").slice(1, -1).map((c) => c.trim());

/** Read the category and template tables of the mapping file. */
export function parseMapping(markdown: string): Map<string, MappedFile> {
  const byId = new Map<string, MappedCategory>();
  const files = new Map<string, MappedFile>();
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("| ")) continue;
    const c = cells(line);
    if (c.length !== 5) continue;
    const id = /^`([^`]+)`$/.exec(c[0]!)?.[1];
    if (id && (c[1] === "use" || c[1] === "model")) byId.set(id, { kind: c[1], slug: c[2]!.replace(/`/g, ""), name: c[3]! });
    else if (/^\d+$/.test(c[0]!)) {
      const categories = c[4]!.split(",").map((x) => {
        const cat = byId.get(x.trim());
        if (!cat) throw new Error(`Row ${c[0]}: unknown category id "${x.trim()}".`);
        return cat;
      });
      files.set(c[2]!, { sr: Number(c[0]), imported: c[1] === "yes", file: c[2]!, url: c[3]!, categories });
    }
  }
  return files;
}

/** Set `imported` to yes in the row of one file. */
export function markImported(markdown: string, file: string): string {
  return markdown
    .split("\n")
    .map((line) => (line.startsWith("| ") && cells(line)[2] === file ? line.replace(/^(\| \d+ \| )no( \|)/, "$1yes$2") : line))
    .join("\n");
}

/** Digits as letters: 1 = a, 2 = b, ... 9 = i, 0 = j. */
const toLetters = (digits: string) => digits.replace(/\d/g, (d) => "jabcdefghi"[Number(d)]!);
/** The number as the extension writes it in a file name: every digit two higher (8 = 10, 9 = 11). In our files it is then in letters. */
const toFileNumber = (digits: string) => digits.replace(/\d/g, (d) => String(Number(d) + 2));

/** The number(s) at the end of a file name (without ".svg") in letters: "...-dieline-322232-1" -> "...-dieline-cbbbcb-a". */
export const fileStemInLetters = (stem: string) => stem.replace(/(?:-\d+)+$/, toLetters);

/** The file name (without ".svg", number still in digits) that a page address gives. */
function stemFromUrl(url: string): string {
  const last = new URL(url).pathname.split("/").pop() ?? "";
  const words = decodeURIComponent(last).toLowerCase().replace(/[^0-9a-z]+/g, "-").replace(/^-+|-+$/g, "");
  return words.replace(/\d+$/, toFileNumber);
}

/**
 * Name and address of the template made from a downloaded file. The number at the end is written in letters, as in the file name
 * ("...-dieline-cbbbcb.svg" -> "... dieline cbbbcb"); numbers elsewhere ("3 side seal pouch") stay.
 * The words come from the page address: a few files were saved under the title of another page (`renamed` is then true).
 */
export function templateNameAndSlug(file: string, url: string): { name: string; slug: string; renamed: boolean } {
  const stem = stemFromUrl(url);
  const m = /^(.*?)((?:-\d+)+)$/.exec(stem);
  let words = stem;
  let code = "";
  if (m) {
    const numbers = m[2]!.slice(1).split("-");
    // Some addresses carry the number twice: "...-116280-116280" is one number.
    const unique = numbers.filter((n, i) => i === numbers.length - 1 || toFileNumber(n) !== numbers[i + 1]);
    words = m[1]!;
    code = unique.map(toLetters).join("-");
  }
  const title = templateNameFromFile(words);
  const tail = code ? `-${code}` : "";
  // An address has 80 characters at most: drop words from the end, never the code.
  let head = slugify(words);
  while (head.length + tail.length > 80) head = head.includes("-") ? head.slice(0, head.lastIndexOf("-")) : head.slice(0, 80 - tail.length);
  return { name: `${title}${code ? ` ${code.replace(/-/g, " ")}` : ""}`.slice(0, 120), slug: `${head}${tail}`, renamed: fileStemInLetters(stem) !== fileStemInLetters(file.replace(/\.svg$/i, "")) };
}

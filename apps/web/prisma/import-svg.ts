/**
 * Import one downloaded SVG template (assets/svg-templates) by writing a migration, then apply it to the database of .env.local.
 * It does what a super admin does on the Add template page: read the SVG, leave out the size arrows, give every line a role,
 * detect the 3D fold, choose the categories. The template starts as a Draft.
 * Address, categories and "imported" come from docs/svg-templates-mapping.md.
 *   npm run db:import-svg -w web -- <file name>
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";
import { Client } from "pg";
import { detectFoldSetup, type FlatDieline } from "@packaging/dieline-engine";
import { excludePaths, importSvg, stripAppLayers, suggestRoles, toFlatDieline } from "@packaging/svg-import";
import { SEED_CATEGORIES } from "../src/lib/category-data";
import { slugify } from "../src/lib/slug";
import { colorRoles, parseSvgColors } from "../src/lib/svg-colors";
import { markImported, parseMapping, templateNameAndSlug, type MappedCategory } from "../src/lib/svg-template-file";
import { buildStoredGeometry } from "../src/lib/template-geometry";

config({ path: ".env.local" });
config();

const ROOT = path.resolve(process.cwd(), "../..");
const FILES = path.join(ROOT, "assets/svg-templates");
const MAPPING = path.join(ROOT, "docs/svg-templates-mapping.md");
const MIGRATIONS = path.resolve(process.cwd(), "prisma/migrations");

/** Size arrows (purple) and the overall size lines around the sheet (grey). They are notes, not part of the box. */
const NOTE_COLORS = new Set(["#731eff", "#7f7f7f"]);
/** One unit in these files is one millimetre. The pixel size in the file only says how big the page showed it. */
const OPTIONS = { unit: "mm", scale: 1, pxPerInch: 96 } as const;

function stop(message: string): never {
  console.error(`FAIL  ${message}`);
  process.exit(1);
}

const text = (s: string) => `'${s.replace(/'/g, "''")}'`;
/** Long text as is, between marks that do not occur in it. */
function raw(s: string): string {
  let tag = "$svg$";
  for (let n = 1; s.includes(tag); n++) tag = `$svg${n}$`;
  return `${tag}${s}${tag}`;
}

function categorySql(id: string, c: MappedCategory): string {
  const order = (SEED_CATEGORIES[c.kind].findIndex((n) => slugify(n) === c.slug) + 1) * 10;
  return `-- ${c.name} (made here when this database does not have it yet)
INSERT INTO "template_category" ("id", "kind", "slug", "name", "sortOrder", "updatedAt")
VALUES (${text(`seed-${c.kind}-${c.slug}`)}, ${text(c.kind)}, ${text(c.slug)}, ${text(c.name)}, ${order}, CURRENT_TIMESTAMP)
ON CONFLICT ("kind", "slug") DO NOTHING;
INSERT INTO "_TemplateToTemplateCategory" ("A", "B")
SELECT ${text(id)}, "id" FROM "template_category" WHERE "kind" = ${text(c.kind)} AND "slug" = ${text(c.slug)}
ON CONFLICT DO NOTHING;`;
}

/** Folder names start with the time, and Prisma runs them in that order: always later than the last one. */
function migrationStamp(): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const d = new Date();
  const now = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const last = readdirSync(MIGRATIONS).filter((n) => /^\d{14}_/.test(n)).sort().at(-1)?.slice(0, 14) ?? "0";
  return now > last ? now : String(BigInt(last) + BigInt(1));
}

async function main() {
  const arg = process.argv.slice(2).join(" ").trim();
  if (!arg) stop("Give the name of one SVG file.");
  const file = `${path.basename(arg).replace(/\.svg$/i, "")}.svg`;

  const mapping = readFileSync(MAPPING, "utf8");
  const row = parseMapping(mapping).get(file);
  if (!row) stop(`${file} is not in docs/svg-templates-mapping.md.`);
  if (row.imported) stop(`${file} is already imported (see docs/svg-templates-mapping.md).`);
  const source = path.join(FILES, file);
  if (!existsSync(source)) stop(`assets/svg-templates/${file} does not exist.`);
  const { name, slug, renamed } = templateNameAndSlug(file, row.url);

  const url = process.env.DATABASE_URL;
  if (!url) stop("DATABASE_URL is not set.");
  const db = new Client({ connectionString: url });
  await db.connect().catch((e: Error) => stop(`No database connection (${e.message}). Start it with "npm run db:up".`));
  try {
    if ((await db.query('SELECT 1 FROM "template" WHERE "id" = $1', [slug])).rowCount) stop(`A template with the address ${slug} already exists.`);
    const same = readdirSync(MIGRATIONS).find((n) => n.endsWith(`_import_${slug.replace(/-/g, "_")}`));
    if (same) stop(`The migration ${same} already imports this file. Apply it with "npx prisma migrate deploy" in apps/web.`);

    // The same steps as the Add template page.
    const full = importSvg(stripAppLayers(readFileSync(source, "utf8")), OPTIONS);
    const notes = new Set(full.styles.filter((s) => s.stroke && NOTE_COLORS.has(s.stroke)).map((s) => s.key));
    const excluded = full.paths.filter((p) => notes.has(p.style)).map((p) => p.id!);
    const dieline = excludePaths(full, excluded);
    const colors = (await db.query(`SELECT "value" FROM "site_setting" WHERE "key" = 'svg-colors'`)).rows[0]?.value;
    const roles = { ...suggestRoles(dieline.styles), ...colorRoles(dieline.styles, parseSvgColors(colors)) };
    const input = { options: { ...OPTIONS }, excluded, roles, referenceStyles: [] };
    // A fold that cannot be detected or does not work is left for the super admin: the template is then flat only.
    const flatOnly = buildStoredGeometry(full, input);
    if (!flatOnly.ok) stop(flatOnly.message);
    const detected = detectFoldSetup(toFlatDieline(dieline, roles) as FlatDieline);
    const withFold = detected.setup ? buildStoredGeometry(full, { ...input, fold: detected.setup }) : null;
    const built = withFold?.ok ? withFold : flatOnly;
    const { geometry, thumbnail } = built;
    const foldNote = geometry.fold
      ? `${geometry.fold.panels.length} panels, ${geometry.fold.hinges.length} folds`
      : `none, flat only (${withFold && !withFold.ok ? withFold.message : "no panels found"})`;

    const sql = `-- Import of assets/svg-templates/${file} (made by the import-svg skill).
INSERT INTO "template" ("id", "generatorId", "name", "category", "description", "sourceUrl", "schemaVersion", "defaultParameters", "status", "published", "source", "geometry", "widthMm", "heightMm", "thumbnail", "hasFold", "updatedAt")
VALUES (${text(slug)}, 'svg-import', ${text(name)}, 'imported', '', ${text(row.url)}, 1, '{}', 'draft', false, 'svg',
  ${raw(JSON.stringify(geometry))},
  ${geometry.dieline.widthMm}, ${geometry.dieline.heightMm},
  ${raw(thumbnail)},
  ${geometry.fold !== null}, CURRENT_TIMESTAMP);

${row.categories.map((c) => categorySql(slug, c)).join("\n\n")}
`;

    // Try it first and undo it: a migration that fails half-way would block every later one.
    await db.query("BEGIN");
    try {
      await db.query(sql);
      const links = await db.query('SELECT 1 FROM "_TemplateToTemplateCategory" WHERE "A" = $1', [slug]);
      if (links.rowCount !== row.categories.length) throw new Error("the categories were not linked");
    } catch (e) {
      await db.query("ROLLBACK");
      stop(`The migration does not work: ${(e as Error).message}. Nothing was written.`);
    }
    await db.query("ROLLBACK");

    const folder = `${migrationStamp()}_import_${slug.replace(/-/g, "_")}`;
    mkdirSync(path.join(MIGRATIONS, folder));
    writeFileSync(path.join(MIGRATIONS, folder, "migration.sql"), sql);
    try {
      execFileSync("npx", ["prisma", "migrate", "deploy"], { stdio: "pipe" });
    } catch (e) {
      const out = e as { stdout?: Buffer; stderr?: Buffer };
      stop(`The migration ${folder} was written but not applied:\n${out.stdout ?? ""}${out.stderr ?? ""}`);
    }
    if (!(await db.query('SELECT 1 FROM "template" WHERE "id" = $1', [slug])).rowCount) stop(`The migration ${folder} ran but the template is not in the database.`);
    writeFileSync(MAPPING, markImported(mapping, file));

    console.log(`OK    ${file}
name        ${name}
address     ${slug}${renamed ? "\nnote        The file carries the title of another page, so the name comes from its URL." : ""}
size        ${geometry.dieline.widthMm.toFixed(1)} x ${geometry.dieline.heightMm.toFixed(1)} mm (flat sheet)
3D fold     ${foldNote}
categories  ${row.categories.map((c) => c.name).join(", ")}
status      Draft
source      ${row.url}
migration   apps/web/prisma/migrations/${folder}/migration.sql (${Math.round(sql.length / 1024)} KB)
edit        /doraadmin/templates/${slug}/edit`);
    if (geometry.fold) for (const w of detected.warnings) console.log(`fold note   ${w}`);
  } finally {
    await db.end();
  }
}

main().catch((e: Error) => stop(e.message));

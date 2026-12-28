/**
 * Import one downloaded SVG template (assets/svg-templates) into the database of .env.local.
 * It does what a super admin does on the Add template page: read the SVG, leave out the size arrows, give every line a role,
 * detect the 3D fold, choose the categories. The template starts as a Draft.
 * Finished templates go to another site with Export and Import on the admin's Templates page.
 * Address, categories and "imported" come from docs/svg-templates-mapping.md.
 *   npm run db:import-svg -w web -- <file name>
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";
import { Client } from "pg";
import { detectFoldSetup, type FlatDieline } from "@packaging/dieline-engine";
import { excludePaths, importSvg, stripAppLayers, suggestRoles, toFlatDieline } from "@packaging/svg-import";
import { SEED_CATEGORIES } from "../src/lib/category-data";
import { slugify } from "../src/lib/slug";
import { colorRoles, parseSvgColors } from "../src/lib/svg-colors";
import { markImported, parseMapping, templateNameAndSlug } from "../src/lib/svg-template-file";
import { buildStoredGeometry } from "../src/lib/template-geometry";

config({ path: ".env.local" });
config();

const ROOT = path.resolve(process.cwd(), "../..");
const FILES = path.join(ROOT, "assets/svg-templates");
const MAPPING = path.join(ROOT, "docs/svg-templates-mapping.md");

/** Size arrows (purple) and the overall size lines around the sheet (grey). They are notes, not part of the box. */
const NOTE_COLORS = new Set(["#731eff", "#7f7f7f"]);
/** One unit in these files is one millimetre. The pixel size in the file only says how big the page showed it. */
const OPTIONS = { unit: "mm", scale: 1, pxPerInch: 96 } as const;

function stop(message: string): never {
  console.error(`FAIL  ${message}`);
  process.exit(1);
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

    // All or nothing: the template with its categories.
    await db.query("BEGIN");
    try {
      await db.query(
        `INSERT INTO "template" ("id", "generatorId", "name", "category", "description", "sourceUrl", "schemaVersion", "defaultParameters", "status", "published", "source", "geometry", "widthMm", "heightMm", "thumbnail", "hasFold", "updatedAt")
         VALUES ($1, 'svg-import', $2, 'imported', '', $3, 1, '{}', 'draft', false, 'svg', $4, $5, $6, $7, $8, CURRENT_TIMESTAMP)`,
        [slug, name, row.url, JSON.stringify(geometry), geometry.dieline.widthMm, geometry.dieline.heightMm, thumbnail, geometry.fold !== null],
      );
      for (const c of row.categories) {
        const order = (SEED_CATEGORIES[c.kind].findIndex((n) => slugify(n) === c.slug) + 1) * 10;
        await db.query(`INSERT INTO "template_category" ("id", "kind", "slug", "name", "sortOrder", "updatedAt") VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP) ON CONFLICT ("kind", "slug") DO NOTHING`, [`seed-${c.kind}-${c.slug}`, c.kind, c.slug, c.name, order]);
        await db.query(`INSERT INTO "_TemplateToTemplateCategory" ("A", "B") SELECT $1, "id" FROM "template_category" WHERE "kind" = $2 AND "slug" = $3`, [slug, c.kind, c.slug]);
      }
      await db.query("COMMIT");
    } catch (e) {
      await db.query("ROLLBACK");
      stop(`Could not save: ${(e as Error).message}. Nothing was written.`);
    }
    writeFileSync(MAPPING, markImported(mapping, file));

    console.log(`OK    ${file}
name        ${name}
address     ${slug}${renamed ? "\nnote        The file carries the title of another page, so the name comes from its URL." : ""}
size        ${geometry.dieline.widthMm.toFixed(1)} x ${geometry.dieline.heightMm.toFixed(1)} mm (flat sheet)
3D fold     ${foldNote}
categories  ${row.categories.map((c) => c.name).join(", ")}
status      Draft
source      ${row.url}
edit        /doraadmin/templates/${slug}/edit`);
    if (geometry.fold) for (const w of detected.warnings) console.log(`fold note   ${w}`);
  } finally {
    await db.end();
  }
}

main().catch((e: Error) => stop(e.message));

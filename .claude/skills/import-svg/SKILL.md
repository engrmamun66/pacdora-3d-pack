---
name: import-svg
description: Import one downloaded SVG from assets/svg-templates into our system as a Draft template, by writing a Prisma migration and applying it to the local database. Follows the super admin's Add template steps (clean up, line roles, 3D fold, categories) and saves the source URL. Use when the user asks to import an SVG template or calls /import-svg <file-name>.
argument-hint: "<file-name>"
---

# Import SVG

The one parameter, a file name from `docs/svg-templates-mapping.md` (with or without `.svg`): `$ARGUMENTS`

If it is empty, ask the user which file. Otherwise run this from the project root:

```bash
npm run -s db:import-svg -w web -- '$ARGUMENTS'
```

The script (`apps/web/prisma/import-svg.ts`) does everything:

1. Reads the URL and the categories from the file's row in the mapping. Stops if the row says it is already imported.
2. Makes the name and the address. The number at the end becomes letters (1 = a, 2 = b, ... 9 = i, 0 = j): `...-dieline-322232` becomes `...-dieline-cbbbcb`. The words come from the URL, because a few files carry the title of another page.
3. Reads the drawing in millimetres, leaves out the size arrows, gives every line a role and detects the 3D fold. Same code as the admin's Save (`apps/web/src/lib/template-geometry.ts`).
4. Tries the SQL and undoes it, then writes `apps/web/prisma/migrations/<time>_import_<address>/migration.sql` and applies it with `prisma migrate deploy`. This also applies any other migration that is still waiting.
5. Sets `imported` to `yes` in the mapping.

## Report

Tell the user, from the output: name, address, sheet size, 3D fold, categories, the migration file and the edit page. Pass on every `note` and `fold note` line. The template is a Draft: a super admin compares it with the page behind Source URL on the edit page, then publishes it.

If it prints `FAIL`, show the reason and stop. Nothing was imported, unless the message says that a migration was written.

## Rules

- One file per call.
- Never edit an import migration after it was applied. Correct the template on its edit page.
- Do not commit or push unless the user asks.

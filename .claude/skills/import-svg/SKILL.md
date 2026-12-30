---
name: import-svg
description: Import one downloaded SVG from assets/svg-templates into our system as a Draft template in the local database. Follows the super admin's Add template steps (clean up, line roles, 3D fold, categories) and saves the source URL. Use when the user asks to import an SVG template or calls /import-svg <file-name>.
argument-hint: "<file-name>"
---

# Import SVG

The one parameter, a file name from `docs/svg-templates-mapping.md` (with or without `.svg`): `$ARGUMENTS`

If it is empty, ask the user which file. Otherwise run this from the project root:

```bash
npm run -s db:import-svg -w web -- '$ARGUMENTS'
```

The script (`apps/web/prisma/import-svg.ts`) does everything:

1. Reads the URL and the categories from the file's row in the mapping. Stops if the template is already in the database. If the row says `yes` but the template is not in the database (it was deleted), it is made again.
2. Makes the name and the address. The number at the end is in letters (1 = a, 2 = b, ... 9 = i, 0 = j), as in the file name: `...-dieline-cbbbcb`. The words come from the URL, because a few files carry the title of another page.
3. Reads the drawing in millimetres, leaves out the size arrows, gives every line a role and detects the 3D fold. Same code as the admin's Save (`apps/web/src/lib/template-geometry.ts`).
4. Saves the template with its categories in the database of `apps/web/.env.local`, all or nothing.
5. Sets `imported` to `yes` in the mapping.

A box of separate pieces (hard boards and wrapping papers) is a split template (`docs/split-templates.md`). Its file is in `assets/svg-templates/split`; the script finds it there by its name. It gets its pieces instead of a 3D fold.

## Report

Tell the user, from the output: name, address, sheet size, 3D fold (for a split template: the `pieces` line instead), categories and the edit page. Pass on every `note` and `fold note` line. The template is a Draft: a super admin compares it with the page behind Source URL on the edit page, then publishes it.

If it prints `FAIL`, show the reason and stop. Nothing was imported.

## Rules

- One file per call.
- The template is only in the local database. It goes to production with Export and Import on the admin's Templates page (`docs/deploy.md`), never with a migration.
- The database decides, not the `imported` column. Never delete a template to import it again, unless the user asks.
- Do not commit or push unless the user asks.

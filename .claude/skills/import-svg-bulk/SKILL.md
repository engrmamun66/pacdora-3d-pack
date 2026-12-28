---
name: import-svg-bulk
description: Import several downloaded SVG templates in one go, by their serial numbers (sr) in docs/svg-templates-mapping.md. Calls the import-svg skill once for every file. Use when the user asks to import several SVG templates or calls /import-svg-bulk <start-from> [limit].
argument-hint: "<start-from> [limit]"
---

# Import SVG in bulk

The two parameters, start-from and limit: `$ARGUMENTS`

- start-from (required): the first row, by the `sr` column of `docs/svg-templates-mapping.md`.
- limit (optional, 1 by default): how many rows to take from there. `2` means row 2 only, `2 10` means the 10 rows from sr 2 to sr 11. Rows that are already imported count too.

Without a start-from number, do not run: import nothing, run no command, and only tell the user how to call it (`/import-svg-bulk <start-from> [limit]`). Do not guess a number. Do the same when a parameter is not a whole number of 1 or more, or when there are more than two.

## Steps

1. List the rows, from the project root. Put the two numbers in `start` and `limit`:

   ```bash
   awk -F' *[|] *' -v start=2 -v limit=10 '$2 ~ /^[0-9]+$/ && $2+0 >= start+0 && $2+0 < start+limit { print $2, $3, $4 }' docs/svg-templates-mapping.md
   ```

   Each line is `sr imported file-name`. Do not read the whole mapping file, it is large.

2. Leave out the rows that say `yes`: they are already imported. If no row is left, say so and stop. If more than 50 are left, tell the user how many and ask before starting.

3. For every row left, in the order of `sr`, call the `import-svg` skill with the Skill tool, with the file name as its argument, and do what it says. One at a time, never in parallel: every import writes to the same mapping file.

4. When a file prints `FAIL`, keep the reason and go on with the next file. Stop the whole run only when the reason would stop every file, such as no database connection.

## Report

Report once, at the end, not after every file:

- How many were imported, skipped (already imported) and failed. If the mapping ended before the limit was reached, say so.
- A table of the imported ones: sr, name, sheet size, 3D fold, categories, edit page.
- Every `note` and `fold note` line, with the sr of its file.
- Every failed file with its reason.

The templates are Drafts: a super admin checks each one and publishes it.

## Rules

- The rules of the `import-svg` skill apply to every file.
- Do not commit or push unless the user asks.

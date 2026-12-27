---
name: fix-svg
description: Fix SVG files pasted from a browser DOM so they open standalone - close HTML void tags such as <input>, replace undefined CSS variable colors, and remove every <image> tag. Use when an SVG shows "Opening and ending tag mismatch", loses its arrow or label colors, or the user asks to clean or fix SVG files. Call it as /fix-svg <file-name | file-path | glob | regex>.
argument-hint: "<file-name | file-path | glob | regex>"
---

# Fix SVG

The one parameter: `$ARGUMENTS`

If it is empty, ask the user which file. Otherwise run this from the project root, keeping the single quotes so the shell does not expand a glob or regex:

```bash
python3 -I .claude/skills/fix-svg/scripts/fix_svg.py '$ARGUMENTS'
```

The parameter is resolved in this order:

1. File or folder path (`assets/svg/test.svg`, `assets/svg`)
2. Bare name, looked up in `assets/svg` (`test` or `test.svg`)
3. Glob (`assets/**/*box*.svg`)
4. Regex on the relative path of every `.svg` in the project (`svg/test-\d+`)

The script edits files in place:

- removes every `<image>` tag
- closes `<input>`, `<br>`, `<hr>`, `<img>`
- replaces `var(--...)` colors (`COLORS` in the script, or the variable's own fallback)
- replaces `&nbsp;` with `&#160;`

A file that is still invalid XML afterwards is left unchanged and reported as `FAIL`. Show the user that error and fix it only after reading the reported line.

Report one line per file, from the script output. Do not change anything else in the SVG (geometry, size, viewBox) unless asked.

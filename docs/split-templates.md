# Split templates

A rigid box is not one sheet that folds. It is 1 to 4 mm hard board, cut in pieces, with papers glued over it by hand. Its template is a **split template**: one SVG file with several separate pieces (2, 3, 7, 11 ... up to 60). The pieces stay separate; the Merged view shows them laid on each other.

## How a template is known to be split
- Column `Template.splitPieces`: 0 = an ordinary template, else the number of pieces. The admin's Templates list shows it ("Split" column) and filters on it (source "Split (separate pieces)").
- The pieces themselves are in the geometry JSON (`StoredGeometry.pieces`): name, kind, part of the box, and the numbers of the first and last line of the piece in the file.
- A split template has no 3D fold, no resizing, no material and no window holes.

## The file
One named group (`data-name`, `inkscape:label` or `id`) per piece, in millimetres, each at its own place. This is what the Chrome extension saves when a page has several drawings.

| In the name | Kind | Part of the box |
|---|---|---|
| `Hard board paper of cover box` | Hard board | Cover box |
| `Outside - Wrapping paper of cover box` | Outside paper | Cover box |
| `Inside - Wrapping paper of cover box` | Inside paper | Cover box |
| `Envelope` | Other piece | Envelope |

An SVG counts as split only when it has at least two such groups that do not lie on each other, every line belongs to one of them, and there is a board or a paper by name. Anything else is an ordinary template. The admin can change kind and part, or switch "Split template" off, in the step "Pieces".

Files that are downloaded go to `assets/svg-templates/split/`. `/import-svg` looks there too.

## Merged view
`stackPieces` finds where each piece lies, from the lines only:
1. A board lies on the outside paper whose fold lines meet its own (4.5 mm of play for the board thickness). A board without folds must have paper under all four corners. The own part of the box is tried first.
2. An inside paper lies on the board by its fold lines, else in the middle of the widest panel.
3. What fits nowhere stands alone: a strip around the walls, a ribbon, an envelope. It is never forced onto a piece.

The slider pulls the layers apart. The view is `?view=merged`.

## Where it lives
| Concern | File |
|---|---|
| Finding pieces, kinds, parts | `packages/svg-import/src/pieces.ts` |
| Laying them on each other | `packages/svg-import/src/stacks.ts` (tests of both: `test/pieces.test.ts`) |
| Stored form and checks | `apps/web/src/lib/template-geometry.ts` (`piecesSchema`, `buildStoredGeometry`) |
| Colours, places on the screen | `apps/web/src/lib/split-view.ts` |
| Pieces list and Merged view | `apps/web/src/components/dielines/split-views.tsx`, used by `workspace.tsx` |
| Admin step "Pieces" | `apps/web/src/components/templates-admin/split-pieces-editor.tsx` |
| Export / Import between servers | `apps/web/src/lib/template-transfer-item.ts` (the pieces travel with the geometry) |

## Not there yet
- 3D: the box from the hard boards, with the artwork of the papers.
- Design Online shows all the pieces on one sheet; artwork is not kept to the papers.
- Downloads hold all the pieces on one sheet, without the bleed of the papers.
- Other sizes than the one in the file.

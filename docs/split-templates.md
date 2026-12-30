# Split templates

A rigid box is not one sheet that folds. It is 1 to 4 mm hard board, cut in pieces, with papers glued over it by hand. Its template is a **split template**: one SVG file with several separate pieces (2, 3, 7, 11 ... up to 60). The pieces stay separate; the Merged view shows them laid on each other.

## How a template is known to be split
- Column `Template.splitPieces`: 0 = an ordinary template, else the number of pieces. The admin's Templates list shows it ("Split" column) and filters on it (source "Split (separate pieces)").
- The pieces themselves are in the geometry JSON (`StoredGeometry.pieces`): name, kind, part of the box, and the numbers of the first and last line of the piece in the file.
- A split template has no stored fold, no material and no window holes. Its 3D box is worked out from the pieces (below).
- `StoredGeometry.flat.sizes` holds the numbers of the purple size arrows of the file (length, width, height). They only help to read the drawing (below).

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

A split template always gets the category **Storage Boxes** and no other (`SPLIT_CATEGORY` in `apps/web/src/lib/category-data.ts`). The importer does it, and the page "Add template" selects it as soon as a split file is chosen.

## Sizes
The dieline page offers Length, Width, Height, the thickness of the board (0.5 to 4 mm in steps of 0.5) and the size mode. Nothing extra is stored in the template: the plan is worked out from the drawing each time (`planSplit`), so a new file can be resized as soon as it is imported.

1. **Read the drawing.** Every piece is cut into stretches between its fold lines, across and down. `planSplit` finds what each stretch is made of: a number of lengths, widths, heights and board thicknesses, plus a rest that never changes (turn-ins, glue strips, play, tabs). The tray gives the size of the box; the size arrows of the file decide when two sizes are about the same.
2. **Draw it again.** `resizeSplit` moves every point with its stretch. Holes keep their size and stay at the same place in their panel, slanted corners keep their slant, and the pieces are laid out on the sheet again so that they do not meet.
3. **No plan, no fields.** When a stretch of more than 45 mm is none of the sizes, `planSplit` returns null and the page says "This box is made in one size". That is so for 2 of the 58 files (`360150`, `360151`). A size is never guessed.

At the size of the file the drawing itself is used, unchanged.

| Size mode | What the numbers mean |
|---|---|
| Manufacture | From fold to fold on the board of the tray, as the file is drawn |
| Inner | The room inside the box |
| Outer | The tray from outside, without cover and lid |

- Walls that stand on the fold lines: inner = drawn less 2 boards (height: 1 board), outer = drawn. Walls that stand around the floor (`walls: "outside"`, the 366 family): inner = drawn, outer = drawn plus 2 boards (height: 1).
- Changing the size mode keeps the numbers that were typed; the box changes.
- The files are drawn for 2 mm board, a few for 1.5 mm. `planSplit` reads that too (`size.thickness`).
- Parameters: `boxLength`, `boxWidth`, `boxHeight`, `sizeMode`, `board`, `bleed` (`apps/web/src/lib/split-sheet.ts`). Projects that were saved before sizes could change open at the size of the file.
- Always take the generator of an imported template from `importedGenerator(...)` and its lines from `splitSheet(...)`. The stored `flat` is only the size of the file.

## Tabs of the dieline page
Pieces, Merged, Split, 3D (`?view=`). **Split** has no side bars: the pieces on the left and the Merged view on the right, half and half, with a line between them that can be dragged. Pointing at a piece on one side lights it up on the other. The 3D tab is there only when the box has a 3D view.

## Merged view
`stackPieces` finds where each piece lies, from the lines only:
1. A board lies on the outside paper whose fold lines meet its own (4.5 mm of play for 2 mm board, more for thicker board: `reachOf`; the sides of windows do not count). A board without folds must have paper under all four corners. The own part of the box is tried first.
2. An inside paper lies on the board by its fold lines, else in the middle of the widest panel.
3. What fits nowhere stands alone: a strip around the walls, a ribbon, an envelope. It is never forced onto a piece.

The slider pulls the layers apart. The view is `?view=merged`.

## 3D view
`rigidBox` (`apps/web/src/lib/rigid-box.ts`) folds every hard board on its own and puts the boards together. Nothing is stored: it is worked out from the pieces each time, so a change of kind or part in the admin's step "Pieces" shows at once (tab "3D" there).

| Kind of box | How it is known | What happens |
|---|---|---|
| Lid on a base | two trays, one part named bottom/base, one top/lid | walls up, lid turns over and comes down: over the base when it is wider, on its rim when it is as wide |
| Book box | one tray and a "cover" board of 3 to 5 panels in a row | tray walls up, tray goes on the floor of the cover, then spine, top and flap |

- A tray = a board with a floor and four walls. The files draw cut lines with small uncut bridges; ends up to 9 mm apart on one line are joined first (`closeBridges`), so the waste in the corners comes off.
- The wall with the round holes (magnets) is turned to the flap.
- The boards are as thick as the size fields say; 2 mm unless the file is drawn for another board.
- Anything else has no 3D tab: drawers and sleeves, doors, tall boxes, boards cut right through that only the paper joins. Pieces without a place (frames, strips, envelopes) are left out; the admin sees which.
- The moving of a board to its place is a fold step of its own: `FoldPart.rest` in the engine (`fold-tree/types.ts`). The camera steps back while the boards lie apart (`viewer3d/follow-fold.ts`).

The design comes from the papers (`rigidPictures`, `apps/web/src/lib/rigid-art.ts`): outside papers on the outside and around the edges, what sticks out folded over to the inside, inside papers on the inside, mirrored, because they are drawn as their printed side is seen. It shows in Design Online, on the shared pages of a Client and in the .glb file.

## Where it lives
| Concern | File |
|---|---|
| Finding pieces, kinds, parts | `packages/svg-import/src/pieces.ts` |
| Laying them on each other | `packages/svg-import/src/stacks.ts` (tests of both: `test/pieces.test.ts`) |
| Reading the sizes, drawing another size | `packages/svg-import/src/split-resize.ts` (tests: `test/split-resize.test.ts`) |
| Size fields, size modes, limits | `apps/web/src/lib/split-sheet.ts` |
| Stored form and checks | `apps/web/src/lib/template-geometry.ts` (`piecesSchema`, `buildStoredGeometry`) |
| Colours, places on the screen | `apps/web/src/lib/split-view.ts` |
| Pieces list, Merged and Split view | `apps/web/src/components/dielines/split-views.tsx`, used by `workspace.tsx` |
| 3D box, artwork on it | `apps/web/src/lib/rigid-box.ts`, `rigid-art.ts` |
| Admin step "Pieces" | `apps/web/src/components/templates-admin/split-pieces-editor.tsx` |
| Export / Import between servers | `apps/web/src/lib/template-transfer-item.ts` (the pieces travel with the geometry) |

## Not there yet
- 3D for the other kinds of boxes (see the table above), for inner frames and for papers around the walls that lie on no board.
- "Starting 3D view" and the product picture from 3D in the admin.
- Design Online shows all the pieces on one sheet; artwork is not kept to the papers.
- Downloads hold all the pieces on one sheet, without the bleed of the papers.
- Sizes for the 2 files without a plan (see "Sizes").
- Artwork stays at its place on the sheet when the size changes, while the pieces move. Choose the size first, then the design.

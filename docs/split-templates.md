# Split templates

A rigid box is not one sheet that folds. It is 1 to 4 mm hard board, cut in pieces, with papers glued over it by hand. Its template is a **split template**: one SVG file with several separate pieces (2, 3, 7, 11 ... up to 60). The pieces stay separate; the Merged view shows them laid on each other.

## How a template is known to be split
- Column `Template.splitPieces`: 0 = an ordinary template, else the number of pieces. The admin's Templates list shows it ("Split" column) and filters on it (source "Split (separate pieces)").
- The pieces themselves are in the geometry JSON (`StoredGeometry.pieces`): name, kind, part of the box, and the numbers of the first and last line of the piece in the file.
- A split template has no fold of its sheet and no window holes. Its material is the paper around the boards (below). Its 3D box is worked out from the pieces, or set up by the admin (below).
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
3. **No plan, no fields.** When a stretch of more than 45 mm is none of the sizes, `planSplit` returns null and the page says "This box is made in one size". That is so for 2 of the 89 files (`360150`, `360151`). A size is never guessed. The walls of a shallow lid do not count: they keep the height they are drawn with, and the box can not be made lower than its lid.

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
Pieces, Merged, Split, 3D (`?view=`). **Split** has no side bars: the pieces on the left and the Merged view on the right, half and half, with a line between them that can be dragged. Pointing at a piece on one side lights it up on the other. The 3D tab is there when the drawing has a hard board that can be read; all 89 files have one.

## Merged view
`stackPieces` finds where each piece lies, from the lines only:
1. A board lies on the outside paper whose fold lines meet its own (4.5 mm of play for 2 mm board, more for thicker board: `reachOf`; the sides of windows do not count). A board without folds must have paper under all four corners. The own part of the box is tried first.
2. An inside paper lies on the board by its fold lines, else in the middle of the widest panel.
3. What fits nowhere stands alone: a strip around the walls, a ribbon, an envelope. It is never forced onto a piece.

The slider pulls the layers apart. The view is `?view=merged`.

## 3D view
Every hard board is folded on its own, and the boards are then put together. How that goes is a **fold setup whose parts have a seat**: the steps and angles of the fold lines, and for each part where it goes (`PartSeat` in the engine, `templates/imported-fold.ts`). A seat is said in words ("on the floor of this panel, against the left wall, from above, in step 3"), so it holds for every size and board.

1. **Read the boards** (`rigid-boards.ts`). Panels and folds of each board, from the lines. The files draw cut lines with small uncut bridges; ends up to 9 mm apart on one line are joined first (`closeBridges`). Boards that only the paper around them joins are put on that paper and become one part (`joinBoards`).
2. **Make the plan** (`rigid-plan.ts`). The kinds of box below are recognised by their boards. Any other box is `known: false`: its boards fold where the drawing has them, until the admin says where they go.
3. **Build the box** (`rigid-box.ts`, and `seat.ts` of the engine). Seats become millimetres for the size and the board that were asked for.

Steps 1 and 2 are done once, at the size of the file (`drawnBoxOf`). Another size only moves the points, so the panels keep their numbers and a setup keeps working.

| Kind of box | How it is known | What happens |
|---|---|---|
| Lid on a base | two trays, one part named bottom/base, one top/lid; a third tray is a neck, two boards of two walls each are a frame | walls up, neck or frame goes into the base, lid turns over and comes down: over the base when it is wider, on its rim when it is as wide. A frame that is higher than the base and the lid carries the lid, and shows in the gap between them (`frameIn`) |
| Book box | one tray and a "cover" board of 3 to 5 panels in a row | tray walls up, tray goes on the floor of the cover, then spine, top and flap |
| Drawer | one tray and one sleeve | sleeve closes, tray slides in |
| Two half sleeves | one tray and two sleeves | the sleeves close from both sides |
| Sleeve in a sleeve | two sleeves, each closed at one end | one slides into the other |
| Double door | one tray and a board with a door on two sides | tray goes in, doors close |
| Tall box | a sleeve that stands on a bottom board, with a lid | sleeve goes around the bottom, inner frame and lid follow |
| Cube with a cover | a ring of walls and a cover | ring stands on the cover, cover closes |
| Cover with side walls | a cover and boards of the size of its ends | walls go in, cover closes |
| Card folder | a cover without a tray | it closes like a book |

- A tray = a board with a floor and four walls. The wall with the round holes (magnets) is turned to the flap.
- The boards are as thick as the size fields say; 2 mm unless the file is drawn for another board.
- Boards without a place (extra strips, layers) are in the setup as "Not in the 3D box", so the admin can bring them in.
- The moving of a part to its place is a fold step of its own: `FoldPart.rest` in the engine (`fold-tree/types.ts`). The camera steps back while the boards lie apart (auto focus, `CartonView`).

### How it looks
- **Material** ("Choose material" on the dieline page) is the paper that is glued around the hard boards: `WRAP_PAPERS` in `components/dielines/units.ts`. The first one (white art paper) is what a box has until someone picks another. The thickness of the hard board is the field under the sizes; a paper does not change it. The admin chooses the paper and the board a template starts with (tab "Material & Paper" of the 3D setup, below). The choice is saved with the project (`template.material`), with its paper pattern (`docs/paper-patterns.md`), and the design page and the shared pages show it (`wrapOf`, `lib/board-look.ts`).
- **What a board line measures** (`markSides` in `rigid-boards.ts`). In most files it is the **outside** of the box: the outside paper bends on that very line. In the lid boxes whose paper bends one board further out (about 2 mm beside the line) it is the **inside**. Each fold is asked on its own. A fold no paper tells about, and two boards that only the paper holds together, count as outside.
- **Folds.** One that measures the outside turns about the outer face of the boards (`Hinge.depth` in the engine), and the boards are cut at a slant there (`Panel.inset`: how much further in the inside face ends). Flat or half open there is a groove with only the thin paper between two boards; closed, the boards meet in the corner without a gap. A fold that bends outward only, or further than 120 degrees, has no slant. One that measures the inside is a sharp corner with the paper around it (`wrappedEdges` of `buildCartonModel`). An ordinary carton keeps its round folds and bare edges.
- **Corners** (`rigid-corners.ts`), where two boards stand next to each other without a fold. Drawn from outside both reach the corner, and both are cut at a slant. Drawn from inside a corner of one board thickness stays open, and one of them reaches over the edge of the other: the one drawn longer, else the one further from the base, of two walls the long one. Fingers as deep as the board is thick are filled; deeper cuts (for a thumb) stay. The flap of a cover that ends before the bottom stays short. Only the 3D box is changed, never the dieline.
- **Places** (`restOf` with `onEdges`). A part is as big as its outside, and lies in the room between the walls of the other one. What stands on its edges (a frame, a sleeve) stands on the floor itself; what lies has its own board below it.
- **Light**: the same as for every other box (`STUDIO_LIGHT` in `carton-view.tsx`): soft, with little from above, so a white top shows on a white backdrop. The backdrop itself is Settings > 3D view.

### 3D setup (admin)
Section "3D setup" of the edit page and step "3D setup" of the wizard. It is the fold editor of ordinary templates (`fold-setup-editor.tsx`) with `boards` given by `split-fold-editor.tsx`: the same drawing, 3D view, Quick sort, steps tables, Undo and Redo. It starts with the plan of the system. The first change makes it the admin's own setup; "Use automatic" in the menu goes back. Opening it, or pressing Apply in Quick sort without a change, changes nothing.

What is different from one sheet of cardboard: the boards are parts, and next to the folds each part goes to its place in a step.

- **Drawing**: every part has a colour. The black numbers are the steps of the folds, the blue number on the base of a part is the step it goes to its place in.
- **Quick sort**: a click on a wall (drawing or 3D) adds its fold to the open step, a click on the base of a part adds the moment it goes to its place (a chip with an arrow; one per part). The steps count across all parts. What is in no step comes after them, in the order it had. "Quick sort" starts empty, "Sort again" with the steps as they are. "Strict" also holds back the parts that are in no step (`onlyParts`).
- **Place** (`part-place-panel.tsx`, from the chip, or "Change its place" in the tab of the part): click the panel it goes to, choose a picture (in it, lid, open lid, on top, around, next to it), turn it by 90°, turn it upside down. Under "More": standing on an edge, where along the panel, a shift in mm, the side it comes from and from how far, leave it where the drawing has it, leave it out of the 3D box, let it be the part that lies still. The part that lies still has "Change its place" too, with the same settings:
  - Most boxes (a tray in a sleeve, in a box or on a cover): the panel shows the box as it would be if this part moved and the first part that goes to it lay still (`letMove`). The first change makes it so; the closed box stays the same and stands the same way, and it happens in the same step. Only the three numbers of mm leave it still: they are kept as the opposite shift of the parts that go to it (`setStillShift`). "Let it lie still" turns a box round in the same way (`setMainPart`).
  - A bottom under a lid, or with a frame that stands on its edge: on any of the others the box would lie upside down or on its side, so the bottom stays still. The panel (`still-place-panel.tsx`) has its three numbers, and below them all settings of the parts that go to it.

  Every number there changes the 3D box at once: while it is typed, with the arrows (keys and buttons), and with the wheel while the field has the focus; a shift that is deleted is 0 (`useLiveNumber` in `live-number.ts`; the panel of a fold uses it too).
- **Move** (next to the zoom buttons): drag a part to another place, as in an ordinary template (`docs/PLAN.md`, "Move tool"). It is where the part lies while the box is open, in every 3D view; the closed box stays the same. The place is kept in the setup (`parts[].at`, `mainAt`, with the panels at the new place); without a move the boards lie as the Merged view has them. At another size the parts keep the room between them (`spreadPieces`, `lib/piece-drag.ts`). Two parts stay 10 mm apart (`BOARD_ROOM`), because the paper of each one also colours its edges, and the papers go along with their part (`prints` in `rigid-box.ts`). Not moved by it: Pieces, Merged, the design sheet and the downloads.
- **Tabs**: one per part, with its name, where it goes, and the table of its folds. A part that is not in the 3D box has "Bring it in". The last tab is "Material & Paper", as on every template.
- **Material & Paper** (`box-material-editor.tsx`): the paper around the boards and the thickness of the boards that a client starts with on the dieline page; the 3D box of the editor, the starting 3D view and the product images show them too. They are kept in `StoredGeometry.boxMaterial` (`lib/box-material.ts`), next to the setup and not in it: choosing a paper leaves the automatic 3D automatic, and Undo is not for it ("Use the usual paper and board" is). Absent = the first paper and the board of the file. Saved projects keep their own. A box that is made in one size only has no board to choose.
- **Panel** (click it on the drawing): name, front of the box, base of its part.
- The edits are pure functions in `assembly-edit.ts`; `assemblyQueue` and `applyAssemblySteps` turn a setup into the chips of Quick sort and back.

The setup is stored in `StoredGeometry.assembly`, at the size of the file. Absent = automatic, so a better recogniser reaches every template that was not set up by hand. It belongs to the panels and fold lines of these boards (`setupFits`): when the lines, line roles or kinds of the pieces change so that the boards are others, the page asks to use the automatic 3D again and does not save. If the recogniser itself ever reads the boards of a saved template in another way, its page shows the automatic 3D.

The design comes from the papers (`rigidPictures`, `apps/web/src/lib/rigid-art.ts`): outside papers on the outside and around the edges, what sticks out folded over to the inside, inside papers on the inside, mirrored, because they are drawn as their printed side is seen. It shows in Design Online, on the shared pages of a Client and in the .glb file.

Some boxes have a paper that joins the box to its lid from outside ("Back - Connection paper"): folded once, one half on a wall of each. The papers of the two boxes end short on those walls, and this one covers them (`joinsOn` in `rigid-box.ts`, `joins` in `prints`). It is found by its size: one level fold, and two halves as big as two walls that are not covered, one of a part called top or lid. The half below the fold lies upside down on the sheet of the box.

### Starting 3D view and product images (admin)
The section "Starting 3D view" of the edit page, and the camera button in the Templates list, work as for an ordinary template (`view-settings-editor.tsx`): the camera, how far the box is closed (with the buttons Flat, Open and Closed) and up to 8 product images, shown next to the dieline in the template list.

- The camera steps back by itself while the boards lie apart (auto focus). What is saved is the view as it is on screen at that fold amount (`getStartView` of `CartonView`, `lib/fold-focus.ts`).
- The artwork of the product images is one picture over all the outside papers as they lie on the boards (`outsideOnly`, `lib/rigid-art.ts`): it goes around the edges, the inside papers stay plain. A panel that no paper covers as a whole gets the picture too, so no part of a wall stays white.
- Another front in the 3D setup turns the saved view with the box (`lib/front-view.ts`).

## Design Online
The online design page shows the merged dieline: the papers, with the outline of each hard board on its paper as a thin grey line (`designSheetOf`, `apps/web/src/lib/design-sheet.ts`). The boards beside them in the file are not drawn, because they are not printed.
- The papers stay where they are on the sheet, so saved artwork, 3D and exports are the same as before; only the picture of the boards moves.
- Inside papers are printed on their own and stay a shape of their own.
- The view, the rulers and the snapping go by the papers. New artwork lands on the top of the lid (`startPanel`).
- A background picture is drawn only on the papers, and in full while it is being moved.

## Where it lives
| Concern | File |
|---|---|
| Finding pieces, kinds, parts | `packages/svg-import/src/pieces.ts` |
| Laying them on each other | `packages/svg-import/src/stacks.ts` (tests of both: `test/pieces.test.ts`) |
| Reading the sizes, drawing another size | `packages/svg-import/src/split-resize.ts` (tests: `test/split-resize.test.ts`) |
| Size fields, size modes, limits | `apps/web/src/lib/split-sheet.ts` |
| Stored form and checks | `apps/web/src/lib/template-geometry.ts` (`piecesSchema`, `seatSchema`, `buildStoredGeometry`) |
| Colours, places on the screen | `apps/web/src/lib/split-view.ts` |
| Pieces list, Merged and Split view | `apps/web/src/components/dielines/split-views.tsx`, used by `workspace.tsx` |
| 3D box: boards, plan, places, box | `apps/web/src/lib/rigid-boards.ts`, `rigid-plan.ts`, `rigid-corners.ts`, `rigid-box.ts`; places in mm: `packages/dieline-engine/src/fold-tree/seat.ts` |
| Papers and boards of the online design page | `apps/web/src/lib/design-sheet.ts` (tests: `design-sheet.test.ts`), drawn by `components/editor/editor-controller.ts` |
| Artwork on the 3D box | `apps/web/src/lib/rigid-art.ts` |
| Admin step "Pieces" | `apps/web/src/components/templates-admin/split-pieces-editor.tsx` |
| Admin step "3D setup" | `apps/web/src/components/templates-admin/split-fold-editor.tsx` (the boards), `fold-setup-editor.tsx` (the screen), `part-place-panel.tsx`, `apps/web/src/lib/assembly-edit.ts` |
| Export / Import between servers | `apps/web/src/lib/template-transfer-item.ts` (the pieces and the 3D setup travel with the geometry) |

## Not there yet
- 3D for papers around the walls that lie on no board, and for a frame whose two papers are one piece in the file (`ehbbaabbc`, `ehbbaab`, `ehbbaac`): the frame is in the 3D box, but without the artwork of its paper.
- In the same three the closed lid stands the wrong way round: its wall with the connection paper is opposite the one of the box, not above it. Half a turn of the lid (its place, `turn` 180) puts it right.
- Artwork in Design Online is not kept to the papers: it can be put beside them, where it is not printed.
- Downloads hold all the pieces on one sheet, without the bleed of the papers.
- Sizes for the 2 files without a plan (see "Sizes").
- Artwork stays at its place on the sheet when the size changes, while the pieces move. Choose the size first, then the design.

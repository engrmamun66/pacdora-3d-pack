# Paper patterns of the 3D views

What the paper of a box looks like in 3D is a setting. For every board family the super admin picks one pattern in
Settings > Paper patterns (`/doraadmin/settings/paper-patterns`), and every 3D view of the site shows it. On the dieline page a
customer can pick another one for their own project ("Paper pattern", under the material).

**Read this before you change how paper looks.** Do not "improve" a pattern in place and do not hard-code one in a page: the
owner compares the patterns and chooses. A new look is a new pattern.

## Rules

1. **"Original" is the look from before there were patterns and never changes.** It is first in every family and the default, so
   the site looks the same until the admin picks something else. Its textures are the `old-` ones in `paper.ts`.
2. **Pattern ids are saved in the database. Never rename or reuse one.** The name and the note may change. A stored id that no
   longer exists falls back to Original (`parsePaperChoice`).
3. **A 3D view gets its paper from the hook**, never from a constant: `paper={usePaperPattern(family)}` on `CartonView`. `family`
   is the material id (`boardOf(...).family` where there is no material picker). A view of a saved project also passes the pattern
   picked for it: `usePaperPattern(family, pattern)`.
4. **With a design on the box** the board under it comes from `renderArtwork`. Give it `paintBoard: paperUnder(paper, colour, thickness)`,
   or the pattern is missing there. Original gives `undefined` on purpose: a design always lay on a flat colour before.
5. **On a rigid box the family is the paper around the hard boards** (`wrapOf`, `lib/board-look.ts`; the papers are `WRAP_PAPERS` in
   `components/dielines/units.ts`). A paper has the id of the board family it looks like, so it shows the pattern of that family. The
   board under it is not seen. With a design on the box, give the pattern to `rigidPictures` as well.
6. A pattern changes the surface only (grain, relief, shine). The board **colours** are in `components/dielines/units.ts`
   (outside) and `lib/board-look.ts` (inside, cut edge).
   White boards are a neutral white, and their cut edge is a little darker than their faces: on a white backdrop that edge is what
   shows a flat sheet or an envelope. The light is the same for every box (`STUDIO_LIGHT` in `components/viewer3d/carton-view.tsx`);
   only the layout icons keep an older one (`iconLight`), because the saved icons were drawn in it.
7. All textures are drawn by our own code. No pictures from other sites.

## Where things are

| What | File (`apps/web/src/`) |
| --- | --- |
| The list of patterns, the saved choice, defaults | `lib/paper-patterns.ts` (test: `lib/paper-patterns.test.ts`) |
| How the new textures are drawn | `components/viewer3d/paper-textures.ts` |
| Laying a pattern on a sheet; the `old-` textures; the cut edge with flutes | `components/viewer3d/paper.ts` (`paintPaper`, `paperUnder`, `paperRelief`) |
| The choice for all components | `components/viewer3d/paper-pattern-provider.tsx` (in `app/layout.tsx`), `usePaperPattern` |
| Reading it from the database (cached) | `server/paper-patterns.ts`, `SiteSetting` key `paper-patterns` |
| Saving | `savePaperPatterns` in `app/doraadmin/actions.ts` |
| The small picture of a pattern (admin page and dieline page) | `components/viewer3d/paper-swatch.tsx` |
| Picking one for a project | `components/dielines/pattern-picker.tsx` |
| Admin page | `app/doraadmin/(panel)/settings/paper-patterns/page.tsx`, `components/admin/paper-patterns-form.tsx` |

The stored value is one id per family, for example
`{"white-paperboard":"linen","kraft-paperboard":"natural","art-paper":"original","corrugated":"original"}`.

## The pattern of a project

- `PatternPicker` (`components/dielines/pattern-picker.tsx`) shows the patterns of the chosen material only. A picked one is kept
  with the material in the project file: `template.material.pattern` (`packages/schema`). It is optional: **absent = the customer did
  not pick, the box follows the admin's choice**. Do not write the site's pattern into a project.
- Order of what a box shows: the picked pattern, else the admin's, else Original (`paperPatternOf`). An id that the material does not
  have counts as not picked.
- It is sent as the form field `pattern` beside `material` and checked in `sentMaterial` (`app/(app)/projects/actions.ts`). While the
  page is open every material remembers its own pick; only the one of the chosen material is saved.
- It goes on to the online design page (`Preview3D`), the shared pages (`PortalScene.pattern`) and the design kept with a 3D sample
  (`captureDesign`). A new page that shows a saved project must pass it too.
- For a box in separate pieces it is the pattern of the paper around the boards (rule 5). Not offered for templates without a material.

## The patterns

| Family | Ids |
| --- | --- |
| White paperboard | `original`, `smooth`, `eggshell`, `linen`, `laid`, `hammered` |
| Kraft paperboard | `original`, `natural`, `smooth`, `ribbed`, `recycled`, `linen` |
| Art paper | `original`, `silk`, `linen`, `leather`, `brushed`, `diamond` |
| Corrugated board | `original`, `natural`, `smooth`, `washboard`, `recycled`, `open-flute` |

Every family has six: two full rows of three in the picker of the dieline page (a test checks it). An id belongs to its family: `smooth` of white card is another pattern than `smooth` of kraft. Two patterns may share a texture
(`linen` on white card and on art paper), each with its own strength and shine. Linen on kraft is the same cloth in brown
inks (`kraft-linen`).

## How a texture works

- A tile of 1024 px = 128 mm that repeats without a seam, drawn the first time it is needed (about 0.15 to 0.2 s) and kept.
- One height map gives both pictures: the colour (that surface lit from the top left, see-through, laid over the board colour)
  and the relief (`bumpMap`). So the two always lie on each other. Do not draw them apart.
- `body` = how much a high place is lighter, `light` = how much a slope is lit or in shade, `gain` = depth of the relief picture.
  The pattern's `surface.relief` sets how much of it is felt, `strength` how much colour shows.
- The brown textures are painted fainter on a light board colour (`onLight` in `paper.ts`), because a client can make a kraft
  box white.
- Washboard is the `natural` texture plus `bands`: the waves of the core shaded into the colour, on the waves of the relief.
- Open flute is single-face board: the same waves without a liner over them (`open`). Its `bands` are round ribs with a dark
  valley, and the relief is deeper. The distance of the ribs follows the thickness of the board, as on Washboard.
- On white board only the dark side of a shape can be seen. Shape a dent by its slope (`light`), not by a darker middle
  (`body`): that looked like spots (Hammered).
- Tried and rejected by the owner: kraft made of thousands of short bent strokes. It looked like felt. Layers of smooth noise
  (`hills`) look like real paper.

## Add a pattern

1. If it needs a new surface: add an id to `PaperTexture` in `lib/paper-patterns.ts` and a maker with the same name to `MAKERS`
   in `paper-textures.ts`. Everything in it must repeat at the tile's edge (whole numbers of lines, threads and hills).
2. Add an entry to the family in `PAPER_PATTERNS`, with a new id. It shows up in the admin page by itself.
3. Add the id to the list in `lib/paper-patterns.test.ts` and to the table above.
4. Look at it on a box from close by and from far away (it must not shimmer), folded and open, and on a light board colour.

To take a pattern away, delete its entry: sites that chose it go back to Original.

## Not affected

- The layout icons (`ICON_PAPER`) and the home page box have their own fixed look.
- Product pictures and layout icons that were saved earlier keep the paper they were taken with.
- PNG export of a design has no paper in it. A GLB file has the colour of the pattern, not the relief.

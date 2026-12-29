# Template layouts and featured backgrounds

The shared (portal) template page shows the box in 3D only. Two admin-managed things change that picture.

## Template Layouts (admin menu, after Templates)

- Table `template_layout` (`name`, `sortOrder`, `active`, `spec` JSON). One list for every template.
- `spec` is a `LayoutSpec` v2 (`apps/web/src/lib/scene-layout.ts`): a list of boxes, a floor mirror, and a camera (turn around, look from, zoom).
  - Each box (up to 12): place (right, up from the floor, towards the viewer), spin, lean forward, lean sideways, size, and a **repeat** (a line of copies with a step right/up/forward, extra spin/lean per copy, optional zig-zag lean; plus rows of such lines for grids), and a shape (wider / taller / deeper). So any quantity, in any direction. At most 48 boxes on screen in all.
  - Distances are in box sizes (the box as it stands after its turn; 1 = touching), so a layout fits any box. Lying flat = lean forward 90°.
  - Glossy floor (`mirror`): a reflection of every box in the floor. Strength (0.05 to 0.8) is how strong it is where the box touches the floor; length (0.1 to 3, in heights of the group) is how far down it reaches. It fades out smoothly with depth, done per pixel in the shader (`onBeforeCompile` on the cloned materials).
  - Presets (`PRESETS` in the same file: 20 of them, such as stacks, flat piles, floating trios, zig-zag, receding row, flat and diamond grids, wide + tall pair) only fill in the box list. First-version layouts (arrangement + count) already stored are converted when read.
- `layoutInstances(spec)` expands the boxes and their repeats into the boxes on screen.
- The admin page (`/doraadmin/template-layouts`) has a live preview on a plain sample box, box tabs with Add / Duplicate / Remove, a "Use this camera" button that copies the preview camera into the layout, up/down order, on/off, and "Add starter layouts" for an empty list.
- On the portal template page the active layouts become the tabs Sample 1, Sample 2 ... in list order. A tab sets `CartonView`'s `layout` prop: the box is cloned (same geometry and materials), each copy is turned, leaned, lowered to the floor and lifted by its steps; with the glossy floor on, flipped clones with the depth fade go under the floor (`ShadowMaterial` ground does not write depth, so they show). The camera glides to the layout's view.
- A Client can take layouts off the page of one of their templates: the checkboxes on the Layouts cards of the online design page (`components/editor/layout-picker.tsx`). All are ticked at the start; "All" beside the title ticks or unticks every one. Unticked ones are kept as ids in the project file (`hiddenLayouts`), so a layout the admin adds later shows by itself. The tabs left are numbered again from Sample 1; with none left the page shows one box and no tabs. Saved at once by `setLayoutsShown`; "Save as" copies the choice.
- The star beside a checkbox chooses the tab that is selected when a customer opens the page (`firstLayout` in the project file, saved at once by `setFirstLayout`). The order of the tabs stays. Without a choice, or while the chosen one is unticked or gone, it is the first ticked one (`startLayoutId`). A star on an unticked layout ticks it too.
- The ruler in the bottom right corner of the 3D view (`viewer3d/dimension-tool.tsx`, the same tool as on the dieline page) shows the sizes: of the box, outside and inside, and with "Panels" of every panel, in mm or inches. It is off when the page opens. With several boxes the sizes go on the one in front (seen from the layout's camera). They are measured on the box as it stands on its own (`refreshDims` in `carton-view.tsx`), so a box that a layout turns, leans, lays down or resizes still shows its real sizes. Numbers step aside for each other and for the tool buttons; a panel number without room is left out until the view is zoomed in.

## Featured backgrounds

- `artwork_item.featured` (boolean). On the Artworks page a star button appears on background pictures (category "Background Image" or "Backgrounds: ..."); only those can be featured.
- Featured pictures are the ones under the portal 3D view. They are served by the public route `/api/portal/backgrounds/[id]` (no sign-in, only featured background pictures).
- A customer's pick is shown at once as the CSS background behind the (see-through) 3D canvas, with the box's shadow on it. It is not saved: not in the order, not in the project.

Layouts are our own arrangements. No third-party mock-up images or layouts are copied.

## Layout icons

- Each layout can have an icon: a square 3D picture (300 x 300 PNG), kept in storage as `layouts/<uuid>.png` (`template_layout.iconKey`) and served publicly by `/api/portal/layout-icons/[id]`. It shows in the admin list and in the Sample tabs of the shared template page.
- "Set this view as icon" (admin, under the preview) takes the preview as it is now. The layout must be saved first.
- The "Box" drop-down above the preview chooses the sample box (`lib/sample-boxes.ts`) the preview and all icons use. It is saved in `site_setting` (`layout-icon-box`). Changing it redraws every saved icon with the new box: a hidden 3D view shows each layout in turn (with the layout's own camera) and its picture replaces the icon.

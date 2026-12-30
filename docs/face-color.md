# Face color (colour of one panel)

A flat colour poured over whole panels of the box, all of them or one, set in the artwork editor ("Face color" tool, the paint bucket in the bar under the dieline). It is kept per panel.

- **Stored** in the artwork as `artwork.faces`: a list of `{ panelId, color }` (`#rrggbb`), one per panel (`faceColor`, `facesOf` in `packages/schema/src/artwork.ts`). Absent = none. Old files have none.
- **Layer order**: board colour, then face colours, then the box background pictures, then every other artwork item. The colour fills the panel's outline and leaves its window holes open (`lib/panel-fill.ts`).
- **Where it shows**: the editor's dieline canvas (`editor-controller.ts`, `drawUnder`), the 3D preview and the PNG download (`editor/artwork-raster.ts`), and the vector exports PDF / SVG / AI / EPS (`packages/vector-scene/src/build.ts`: one filled path per face, in the Artwork layer, named "Face color <panel>").
- **Editor** (`components/editor/face-color-popup.tsx`): the paint bucket in the tool bar under the dieline opens the Face color popup at once, over the middle of that bar; nothing has to be clicked on the dieline. A colour goes to the whole box (every panel). To colour one panel, choose it in the list of the popup; it is outlined on the dieline. A choice (a colour, "no color", or any colour when its picker closes) is one undo step (`EditorController.setFaces`) and closes the popup. So does a press outside the popup and the tool bar, and Esc. The popup says so when the panels have different colours, because a colour for the whole box replaces them, and when a background picture is drawn over the colour.
- Tests: `packages/vector-scene/test/scene.test.ts` ("face colours").

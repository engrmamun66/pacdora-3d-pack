"use client";

import { useDeferredValue, useMemo } from "react";
import { Wand2 } from "lucide-react";
import { unmovePieces, type FoldSetup, type WatermarkSpec } from "@packaging/dieline-engine";
import { pieceDrawings, type FlatDielineData, type SheetPiece } from "@packaging/svg-import";
import { Button } from "@/components/ui/button";
import { boardLines } from "@/lib/assembly-edit";
import { wrapOf } from "@/lib/board-look";
import type { BoxMaterial } from "@/lib/box-material";
import { drawnBoxOf, rigidBox, rigidBoxOf, setupFits } from "@/lib/rigid-box";
import { importedGenerator, splitPlanOf } from "@/lib/split-sheet";
import type { ViewSettings } from "@/lib/view-settings";
import { BoxMaterialEditor } from "./box-material-editor";
import { FoldSetupEditor, type BoardsMode } from "./fold-setup-editor";

/**
 * How the boards of a split template fold and go together in 3D: the fold editor of ordinary templates, with parts that go to a place next
 * to the folds. The system works the setup out for the kinds of box it knows; the first change makes it the admin's own, which is saved
 * with the template. It holds for every size of the box.
 */
export function SplitFoldEditor({ source: given, assembly, onChange, material, onMaterial, onQuickChange, watermark, startView = null, memoryKey }: {
  /** The lines of the template (with its size arrows) and the pieces on them. */
  source: { flat: FlatDielineData; pieces: SheetPiece[] };
  /** The admin's setup; null = worked out by the system. */
  assembly: FoldSetup | null;
  onChange: (next: FoldSetup | null) => void;
  /** The paper and the board the template starts with (tab "Material & Paper"); null = the usual ones. */
  material: BoxMaterial | null;
  onMaterial: (next: BoxMaterial | null) => void;
  /** Told when Quick sort opens or closes, so the page can clear the bottom of the window for it. */
  onQuickChange?: (open: boolean) => void;
  watermark: WatermarkSpec | null;
  /** The template's saved starting 3D view. */
  startView?: ViewSettings | null;
  /** Edit page: the open tab is remembered under this name when a save builds the editor again. */
  memoryKey?: string;
}) {
  // Reading the boards takes a moment, so it waits until the typing of a part's name is over.
  const source = useDeferredValue(given);
  const made = useMemo<BoardsMode | null>(() => {
    const drawings = pieceDrawings(source.flat, source.pieces);
    const drawn = drawnBoxOf(source);
    const build = (setup: FoldSetup | null) => rigidBox(drawings, drawn.thickness, { setup, drawn: { box: drawn } });
    const box = build(null);
    return box ? { build, automatic: box.setup } : null;
  }, [source]);
  // The 3D has the board that is chosen. The setup itself stays at the size of the file, so it does not change with the board.
  const drawnBoard = splitPlanOf(source)?.size.thickness ?? null;
  const board = drawnBoard === null || material?.board === drawnBoard ? undefined : material?.board;
  const boards = useMemo<BoardsMode | null>(() => {
    if (!made || board === undefined) return made;
    return { ...made, build: (setup) => rigidBoxOf({ ...source, assembly: setup }, importedGenerator(source).generate({ board })) };
  }, [made, source, board]);
  // The automatic setup is only passed on, never stored: a better recogniser then reaches every template that was not set up by hand.
  const fits = assembly === null || (boards !== null && setupFits(assembly, boards.automatic));
  const fold = boards && (assembly && fits ? assembly : boards.automatic);
  const flat = useMemo<FlatDielineData | null>(() => (fold ? { ...boardLines(unmovePieces(fold)), bleed: [], guide: [] } : null), [fold]);

  if (!boards || !fold || !flat) return <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">There is no hard board in this drawing that can be folded. Check in Pieces what each piece is.</p>;
  if (!fits) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
        <p className="mr-auto">The boards changed after the 3D was set up. Use the automatic 3D, then set it up for these boards.</p>
        <Button type="button" variant="dark" size="sm" onClick={() => onChange(null)}><Wand2 className="size-4" aria-hidden /> Use automatic</Button>
      </div>
    );
  }
  return (
    <FoldSetupEditor
      boards={boards}
      boxPaper={wrapOf(material?.paper?.typeId)}
      materialTab={<BoxMaterialEditor value={material} drawnBoard={drawnBoard} onChange={onMaterial} />}
      flat={flat}
      fold={fold}
      stale={false}
      startView={startView}
      watermark={watermark}
      {...(memoryKey ? { memoryKey } : {})}
      {...(onQuickChange ? { onQuickChange } : {})}
      onChange={(next) => {
        if (next !== fold) onChange(next === boards.automatic ? null : next);
      }}
    />
  );
}

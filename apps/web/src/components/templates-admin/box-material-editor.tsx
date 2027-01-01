"use client";

import { useState } from "react";
import type { ParamDescriptor } from "@packaging/dieline-engine";
import { MaterialPicker, ThicknessField } from "@/components/dielines/settings-fields";
import { openingPaper, WRAP_PAPERS, type Unit } from "@/components/dielines/units";
import type { BoxMaterial } from "@/lib/box-material";
import { BOARD_RANGE } from "@/lib/split-sheet";
import { UnitSwitch } from "./default-material-field";
import { InfoTip } from "./help-tip";

const BOARD: ParamDescriptor & { kind: "number" } = { key: "board", kind: "number", label: "Board thickness", unit: "mm", group: "Material", ...BOARD_RANGE, optional: true };

/**
 * Admin tab "Material & Paper" of a split template: the paper around the hard boards and how thick these are when a client opens the
 * template. The same two fields as on the dieline page, where clients can change them.
 */
export function BoxMaterialEditor({ value, drawnBoard, onChange }: {
  value: BoxMaterial | null;
  /** The board the file is drawn for, mm. Null = the box is made in one size only, so its board cannot be chosen. */
  drawnBoard: number | null;
  onChange: (next: BoxMaterial | null) => void;
}) {
  const [unit, setUnit] = useState<Unit>("mm");
  const paper = openingPaper(value?.paper);
  const setBoard = (text: string) => {
    const mm = Number(text);
    if (text.trim() === "") onChange(value?.paper ? { paper: value.paper } : null); // empty = the board of the file
    else if (mm >= BOARD_RANGE.min && mm <= BOARD_RANGE.max) onChange({ ...value, board: mm });
  };
  return (
    <section aria-label="Material and paper" className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="text-base font-semibold">Material & Paper</h3>
          <InfoTip label="Material & Paper">What the box is made of when a client opens this template. They can change it on the dieline page. Projects that are already saved keep their own.</InfoTip>
        </div>
        <UnitSwitch unit={unit} onChange={setUnit} />
      </div>
      <fieldset className="flex flex-col gap-3 rounded-xl border p-3">
        <legend className="px-1 text-sm font-medium">Material</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <MaterialPicker types={WRAP_PAPERS} typeId={paper.typeId} gradeId={paper.gradeId} unit={unit} onPick={(typeId, gradeId) => onChange({ ...value, paper: { typeId, gradeId } })} />
          {drawnBoard === null ? (
            <p className="self-end pb-2 text-xs text-muted-foreground">This box is made in one size, with the board of the file.</p>
          ) : (
            <ThicknessField
              p={BOARD}
              value={String(value?.board ?? drawnBoard)}
              unit={unit}
              grade={{ id: "hard-board", name: "Hard board", thickness: drawnBoard, fixed: false, suggest: [BOARD_RANGE.min, BOARD_RANGE.max] }}
              step={BOARD_RANGE.step}
              help="The hard board the box is made of. The cover, the lid and all the papers follow it."
              onChange={setBoard}
            />
          )}
        </div>
        <p className="text-xs text-muted-foreground">{drawnBoard === null ? "The paper that is glued around the hard boards." : "The paper that is glued around the hard boards, and how thick these boards are."}</p>
        {value ? (
          <button type="button" className="self-start text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => onChange(null)}>
            Use the usual paper and board
          </button>
        ) : null}
      </fieldset>
    </section>
  );
}

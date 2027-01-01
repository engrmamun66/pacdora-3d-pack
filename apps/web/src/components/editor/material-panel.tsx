"use client";

import { PatternPicker } from "@/components/dielines/pattern-picker";
import { MaterialPicker, ThicknessField } from "@/components/dielines/settings-fields";
import type { MaterialType } from "@/components/dielines/units";
import type { ParamDescriptor } from "@packaging/dieline-engine";
import type { ProjectMaterial } from "@/lib/material-choice";

/**
 * What the box is made of, as on the dieline page: the board (or the paper around the hard boards), its thickness when the board leaves
 * that open, and its paper pattern. Under the properties on the right, or a tab of its own in the compact layout.
 */
export function MaterialPanel({ types, value, board, split, onPick, onThickness, onPattern }: {
  types: readonly MaterialType[];
  value: ProjectMaterial;
  /** The thickness field of the dieline (its limits). */
  board: (ParamDescriptor & { kind: "number" }) | undefined;
  /** A box of hard boards: the material is the paper around them. */
  split: boolean;
  onPick: (typeId: string, gradeId: string) => void;
  /** Text in mm, at every key. */
  onThickness: (mm: string) => void;
  onPattern: (id: string) => void;
}) {
  const type = types.find((t) => t.id === value.typeId) ?? types[0]!;
  const grade = type.grades.find((g) => g.id === value.gradeId) ?? type.grades[0]!;
  return (
    <section aria-label="Material of the box" className="flex flex-col gap-3 border-t px-3 pt-2 pb-3">
      <h2 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Choose material</h2>
      <MaterialPicker types={types} typeId={type.id} gradeId={grade.id} unit="mm" onPick={onPick} />
      {board && !split && !grade.fixed ? <ThicknessField p={board} value={String(value.thickness ?? grade.thickness)} unit="mm" grade={grade} help="A thicker board can move the fold lines a little. The artwork stays on its panel." onChange={onThickness} /> : null}
      <PatternPicker family={type.id} picked={value.pattern} color={type.color} thickness={value.thickness ?? 0} onPick={onPattern} />
      {split ? <p className="text-xs text-muted-foreground">The paper that is glued around the hard boards.</p> : null}
    </section>
  );
}

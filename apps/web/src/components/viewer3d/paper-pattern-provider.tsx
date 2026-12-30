"use client";

import { createContext, useContext, type ReactNode } from "react";
import { DEFAULT_PAPER_CHOICE, paperPatternOf, type PaperChoice, type PaperPattern } from "@/lib/paper-patterns";

const Choice = createContext<PaperChoice>(DEFAULT_PAPER_CHOICE);

/** Around every page (the root layout): the paper pattern the admin chose for each board family. */
export function PaperPatternProvider({ choice, children }: { choice: PaperChoice; children: ReactNode }) {
  return <Choice value={choice}>{children}</Choice>;
}

/**
 * The paper pattern of a board family, for the `paper` of a `CartonView`: the one the customer `picked` for the project, else the one
 * of the site (Settings > Paper patterns). For a box of hard boards `family` is the paper around them (`wrapOf`, lib/board-look.ts).
 * See docs/paper-patterns.md.
 */
export function usePaperPattern(family: string | undefined, picked?: string | null): PaperPattern {
  return paperPatternOf(family, useContext(Choice), picked);
}

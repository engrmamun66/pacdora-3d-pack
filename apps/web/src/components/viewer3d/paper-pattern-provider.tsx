"use client";

import { createContext, useContext, type ReactNode } from "react";
import { DEFAULT_PAPER_CHOICE, paperPatternOf, wrapPaperOf, type PaperChoice, type PaperPattern } from "@/lib/paper-patterns";

const Choice = createContext<PaperChoice>(DEFAULT_PAPER_CHOICE);

/** Around every page (the root layout): the paper pattern the admin chose for each board family. */
export function PaperPatternProvider({ choice, children }: { choice: PaperChoice; children: ReactNode }) {
  return <Choice value={choice}>{children}</Choice>;
}

/**
 * The paper pattern of a board family, for the `paper` of a `CartonView`: the one the customer `picked` for the project, else the one
 * of the site (Settings > Paper patterns). `wrapped` = hard boards with paper glued around them (rigid boxes): the board is hidden
 * there, so its pattern does not count. See docs/paper-patterns.md.
 */
export function usePaperPattern(family: string | undefined, wrapped = false, picked?: string | null): PaperPattern {
  const choice = useContext(Choice);
  return wrapped ? wrapPaperOf(family) : paperPatternOf(family, choice, picked);
}

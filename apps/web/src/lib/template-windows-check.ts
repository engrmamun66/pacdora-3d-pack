import { applyWindows, type GeneratorDefinition, type WindowSpec } from "@packaging/dieline-engine";

/** The windows must all fit the dieline a new project starts with (the engine decides); returns the reason when one does not. */
export function windowsProblem(gen: GeneratorDefinition, params: Record<string, unknown>, windows: readonly WindowSpec[]): string | null {
  if (windows.length === 0) return null;
  try {
    const r = applyWindows(gen.generate(params), windows);
    return r.problems.length === 0 ? null : `A window hole does not fit: ${r.problems[0]!.message}`;
  } catch {
    return "The window holes could not be checked against this dieline.";
  }
}

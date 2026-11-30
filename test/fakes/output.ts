// An in-memory OutputPort (flyingrobots/footprint#109): it records what the logic reports, in
// order, as domain values, so a logic test can read what a run said without parsing JSON Lines.
import type { FootprintResult, OutputPort, Problem, StepDetail } from "../../src/ports/index.ts";

export type Reported =
  | { readonly kind: "result"; readonly result: FootprintResult }
  | { readonly kind: "step"; readonly decision: string; readonly why: string; readonly detail?: StepDetail }
  | { readonly kind: "warning"; readonly problem: Problem }
  | { readonly kind: "error"; readonly problem: Problem };

export function memoryOutput(): OutputPort & { readonly reported: readonly Reported[] } {
  const reported: Reported[] = [];
  return {
    reported,
    result: (result) => { reported.push({ kind: "result", result }); },
    step: (decision, why, detail) => { reported.push(detail === undefined ? { kind: "step", decision, why } : { kind: "step", decision, why, detail }); },
    warning: (problem) => { reported.push({ kind: "warning", problem }); },
    error: (problem) => { reported.push({ kind: "error", problem }); },
  };
}

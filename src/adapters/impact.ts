import { z } from "zod";
import { impactKey, type ImpactEntry, type ParsedImpact } from "../impact.ts";

const Text = z.string().refine((value) => value.trim() !== "");
const Reading = z.strictObject({
  symbol: Text,
  system: Text,
  file: Text.optional(),
  impact: Text,
  dataFlow: Text,
  changesBehaviourWhen: Text.optional(),
  forGood: Text.optional(),
  forBad: Text.optional(),
});

/** Decode one annotation object per nonblank JSON Lines record. */
export function parseImpact(text: string): ParsedImpact {
  const entries: ImpactEntry[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    if (raw.trim() === "") continue;
    const line = index + 1;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch (error) {
      return { ok: false, line, problem: "not JSON: " + (error instanceof Error ? error.message : String(error)) };
    }
    const parsed = Reading.safeParse(value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.code === "unrecognized_keys") {
        return { ok: false, line, problem: "unknown keys " + issue.keys.join(", ") + "; the keys are " + Reading.keyof().options.join(", ") };
      }
      const field = issue?.path[0];
      return { ok: false, line, problem: field === undefined ? "not a JSON object" : String(field) + " must be a non-empty string" };
    }

    const { symbol, system, file, impact, dataFlow, changesBehaviourWhen, forGood, forBad } = parsed.data;
    const key = impactKey(symbol, system, file);
    if (seen.has(key)) {
      return { ok: false, line, problem: "a second entry for symbol " + symbol + " in " + system + (file === undefined ? "" : " at " + file) };
    }
    seen.add(key);
    entries.push({
      symbol, system, impact, dataFlow,
      ...(file === undefined ? {} : { file }),
      ...(changesBehaviourWhen === undefined ? {} : { changesBehaviourWhen }),
      ...(forGood === undefined ? {} : { forGood }),
      ...(forBad === undefined ? {} : { forBad }),
    });
  }
  return { ok: true, entries };
}

import { codeSpan } from "./cell.ts";

export interface EvaluationIdentity {
  readonly head: string | null;
  readonly evaluatedAt: string;
}

const EVALUATION_PREFIX = "Evaluated head ";
const EVALUATION_LINE = /^Evaluated head (?:`([0-9a-f]{40}|[0-9a-f]{64})`|unavailable) · `(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)`$/;

export function renderEvaluation({ head, evaluatedAt }: EvaluationIdentity): string {
  return EVALUATION_PREFIX + (head === null ? "unavailable" : codeSpan(head)) + " · " + codeSpan(evaluatedAt);
}

export function readEvaluation(body: string): EvaluationIdentity | undefined {
  for (const line of body.split(/\r?\n/, 12)) {
    const match = EVALUATION_LINE.exec(line);
    if (match?.[2] !== undefined && Number.isFinite(Date.parse(match[2]))) {
      return { head: match[1] ?? null, evaluatedAt: match[2] };
    }
  }
  return undefined;
}

export function showObservedHead(body: string, evaluation: EvaluationIdentity, observed: string): string {
  if (evaluation.head === null || evaluation.head === observed) return body;
  const line = renderEvaluation(evaluation);
  return body.replace(line, [
    line,
    "",
    "> [!WARNING]",
    "> **PR head moved since evaluation.** GitHub reported " + codeSpan(observed) +
      ". This report describes " + codeSpan(evaluation.head) + ".",
  ].join("\n"));
}

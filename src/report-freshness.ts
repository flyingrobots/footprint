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

const MOVEMENT_NOTICE = /\r?\n\r?\n> \[!WARNING\]\r?\n> \*\*PR head moved since evaluation\.\*\* GitHub reported `(?:[0-9a-f]{40}|[0-9a-f]{64})`\. This report describes `(?:[0-9a-f]{40}|[0-9a-f]{64})`\./g;

export function showObservedHead(body: string, evaluation: EvaluationIdentity, observed: string): string {
  const report = body.replace(MOVEMENT_NOTICE, "");
  if (evaluation.head === null || evaluation.head === observed) return report;
  const line = renderEvaluation(evaluation);
  return report.replace(line, [
    line,
    "",
    "> [!WARNING]",
    "> **PR head moved since evaluation.** GitHub reported " + codeSpan(observed) +
      ". This report describes " + codeSpan(evaluation.head) + ".",
  ].join("\n"));
}

const PUBLICATION_MARKER = "<!-- footprint:publication/";
const MANAGED_PUBLICATION = /^<!-- footprint:publication\/1: ([0-9a-f]{64}) ([1-9]\d*) ([1-9]\d*) ([01]) -->$/gm;

interface Publication {
  readonly issuer: string;
  readonly run: number;
  readonly attempt: number;
  readonly phase: number;
}

export function readPublication(body: string): Publication | "unreadable" | undefined {
  if (!body.includes(PUBLICATION_MARKER)) return undefined;
  const matches = [...body.matchAll(MANAGED_PUBLICATION)];
  const match = matches[0];
  if (matches.length !== 1 || match?.[1] === undefined) return "unreadable";
  const [run, attempt, phase] = match.slice(2).map(Number);
  if (run === undefined || attempt === undefined || phase === undefined ||
      ![run, attempt, phase].every(Number.isSafeInteger)) return "unreadable";
  return { issuer: match[1], run, attempt, phase };
}

export function comparePublications(candidate: Publication, current: Publication): number {
  if (candidate.run !== current.run) return candidate.run - current.run;
  // A rerun of the initial phase still uses the pull request event's original commits.
  if (candidate.phase !== current.phase) return candidate.phase - current.phase;
  return candidate.attempt - current.attempt;
}

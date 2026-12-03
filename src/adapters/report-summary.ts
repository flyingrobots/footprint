import { z } from "zod";
import { REPORT_SUMMARY_BUDGET, type ReportSummary } from "../report-summary.ts";

const PREFIX = "<!-- footprint:summary/1: ";
const SUFFIX = " -->";
const commit = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/).nullable();
const count = z.int().nonnegative();
const Summary = z.strictObject({
  subject: commit, base: commit, target: commit,
  files: count, added: count, removed: count,
  open: count.nullable(), intersecting: count.nullable(),
  exportsAdded: count.nullable(), exportsRemoved: count.nullable(), exportsChanged: count.nullable(),
  receipt: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/).nullable(),
});

export function encodeSummary(summary: ReportSummary): string {
  const marker = PREFIX + Buffer.from(JSON.stringify(summary), "utf8").toString("base64") + SUFFIX;
  return marker.length <= REPORT_SUMMARY_BUDGET ? marker : "";
}

export function decodeSummary(markdown: string): ReportSummary | undefined {
  const candidates = markdown.split(/\r?\n/).filter((line) => line.startsWith("<!-- footprint:summary/"));
  const line = candidates[0];
  if (candidates.length !== 1 || line === undefined || line.length > REPORT_SUMMARY_BUDGET ||
    !line.startsWith(PREFIX) || !line.endsWith(SUFFIX)) return undefined;
  const payload = line.slice(PREFIX.length, -SUFFIX.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return undefined;
  try {
    const bytes = Buffer.from(payload, "base64");
    if (bytes.toString("base64") !== payload) return undefined;
    const summary = Summary.safeParse(JSON.parse(bytes.toString("utf8")));
    return summary.success ? summary.data : undefined;
  } catch {
    return undefined;
  }
}

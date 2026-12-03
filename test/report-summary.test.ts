import { expect, setDefaultTimeout, test } from "bun:test";
import { decodeSummary, encodeSummary } from "../src/adapters/report-summary.ts";
import { compareReports, REPORT_SUMMARY_BUDGET, type ReportSummary } from "../src/report-summary.ts";

setDefaultTimeout(0);

const SHA = "0123456789abcdef".repeat(2) + "12345678";
const HEAD = "1".repeat(40);
const NEXT = "2".repeat(40);
const out: ReportSummary = {
  subject: HEAD, base: SHA, target: SHA,
  files: 7, added: 30, removed: 11, open: 8, intersecting: 0,
  exportsAdded: 4, exportsRemoved: 1, exportsChanged: 0,
  receipt: "01M8WSK14AH657A9E3NG6XVAXA",
};

test("a fresh runner can recover the bounded summary and compare supported observations", () => {
  const marker = encodeSummary(out);
  expect(marker.length).toBeLessThanOrEqual(REPORT_SUMMARY_BUDGET);
  expect(decodeSummary("# Footprint\n\n" + marker)).toEqual(out);
  expect(compareReports(false, undefined, out)).toBe("First report");
  expect(compareReports(true, undefined, out)).toBe("Previous report baseline unavailable");
  expect(compareReports(true, out, { ...out, receipt: null })).toBe("No change in the computed figures");
  expect(compareReports(true, out, { ...out, subject: NEXT, added: 36 })).toBe("Evaluated head changed. Added lines 30 → 36");
  expect(compareReports(true, out, { ...out, target: NEXT })).toBe("Comparison target changed. No change in the computed figures");
  expect(compareReports(true, out, { ...out, intersecting: 2 })).toBe("Shared-file pull request count 0 → 2");
  expect(compareReports(true, out, { ...out, open: null })).toBe("Open pull request count unavailable");
});

test("malformed, unsupported and oversized summary markers are unavailable", () => {
  const marker = encodeSummary(out);
  for (const text of [
    marker.replace("summary/1", "summary/2"),
    marker.replace(/: [^ ]+ /, ": ! "),
    marker + "\n" + marker,
    "<!-- footprint:summary/1: " + "a".repeat(REPORT_SUMMARY_BUDGET) + " -->",
    "ordinary Markdown",
  ]) expect(decodeSummary(text)).toBeUndefined();
  let seed = 91;
  for (let sample = 0; sample < 96; sample += 1) {
    const bytes = Uint8Array.from({ length: sample + 1 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed >>> 24;
    });
    const payload = Buffer.from(bytes).toString("base64");
    expect(decodeSummary("<!-- footprint:summary/1: " + payload + " -->")).toBeUndefined();
  }
});

// The export-surface diff: which exported symbols a change added, removed or re-signed.
//
// The facts come from graft's CLI contract, `graft struct exports <base-ref> <head-ref> --json`,
// which carries `_schema` `graft.cli.struct_exports` 1.0.0 (AGENTS.md, flyingrobots/footprint#8).
// footprint binds to that exact (id, version) pair: a different version is an unavailable section
// with a stated reason, never a crash and never a silent omission. Nothing here imports a graft
// module, and nothing reaches into its dist.
//
// graft is run, and its answer decoded, by src/adapters/graft.ts behind the GraftPort
// (flyingrobots/footprint#106); this module chooses what is compared and builds the result.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { $ } from "bun";
import { canonical, sha256 } from "@flyingrobots/parley-emit";
import { SCAN_METHOD, scanCallSites, sitesFor, type CallSiteScan } from "./callsites.ts";
import {
  MITIGATION_RULE,
  SYSTEM_RULE,
  SYSTEM_RULE_DETAIL,
  UNASSIGNED_SYSTEM,
  assignCallSite,
  systemCounts,
  type AssignedCallSite,
  type SystemRow,
} from "./systems.ts";
import type { UnsupportedLanguage } from "./languages.ts";
import type { GraftPort } from "./ports/index.ts";

export const BLAST_RADIUS_SCHEMA = JSON.parse(
  readFileSync(join(import.meta.dir, "../schemas/footprint.blast_radius.schema.json"), "utf8"),
) as Record<string, unknown>;
export const BLAST_RADIUS_TYPE = { id: "footprint.blast_radius", version: "1.1.0" } as const;

/** The one graft contract this reads. A different version is stated as unavailable. */
export const GRAFT_EXPORTS_CONTRACT = { id: "graft.cli.struct_exports", version: "1.0.0" } as const;

export type UnavailableCode =
  | "graft.not_resolved"
  | "graft.exports_failed"
  | "graft.output_unreadable"
  | "graft.schema_mismatch"
  | "range.unresolved";

export interface ExportedSymbol {
  readonly symbol: string;
  readonly file: string;
  readonly kind?: string;
  readonly signature?: string;
  readonly previousSignature?: string;
  /**
   * Where the symbol's name occurs in the tracked files at head, with file and line, the system
   * that contains it and the mitigation its row carries (flyingrobots/footprint#11). Present once
   * a call-site scan has been attached (`withCallSites`); absent, never `[]`, when none has, so an
   * unscanned symbol can never be read as one nothing references.
   */
  readonly callSites?: readonly AssignedCallSite[];
}

export interface ExportSurface {
  readonly base: string;
  readonly head: string;
  readonly added: readonly ExportedSymbol[];
  readonly removed: readonly ExportedSymbol[];
  readonly signatureChanged: readonly ExportedSymbol[];
  /** graft's own judgement, passed through verbatim; footprint derives no semver impact. */
  readonly semverImpact: string | null;
  /** How the call sites on the symbols above were found, or that they were not looked for. */
  readonly callSiteScan: CallSiteScan;
}

export type Exports =
  | { readonly available: true; readonly surface: ExportSurface }
  | { readonly available: false; readonly reason: { readonly code: UnavailableCode; readonly detail: string } };

export function unavailableExports(code: UnavailableCode, detail: string): Exports {
  return { available: false, reason: { code, detail } };
}

/**
 * Ask graft over the contract. `graft` is null when it could not be resolved, which is a stated limitation
 * rather than an error: enrichment is optional and the section is never omitted.
 *
 * A three-dot range is compared from the merge base, matching the composition's own semantics, so
 * exported symbols the default branch moved elsewhere are not reported as this change's doing.
 */
export async function exportSurface(graft: GraftPort | null, repo: string, range: string): Promise<Exports> {
  if (graft === null) {
    return unavailableExports("graft.not_resolved", "graft could not be resolved through the package dependency, PATH or FOOTPRINT_GRAFT");
  }
  const { head } = rangeEnds(range);
  const resolved = await rangeBase(repo, range);
  if (!resolved.ok) return unavailableExports("range.unresolved", `${resolved.detail}, so there is no merge base to compare the export surface from`);
  // Under a deadline (flyingrobots/footprint#100): a graft that stalls is stopped, and the section
  // is unavailable with the reason rather than holding the run.
  return graft.exportSurface(resolved.ref, head);
}

/**
 * The ref graft is given as the base of a range: the merge base for a three-dot range, so what
 * the default branch gained after the branch was cut is not attributed to the branch
 * (flyingrobots/footprint#39), and the written base itself for a two-dot range. Every graft call
 * in a run takes its base from here, so the sections cannot disagree about what was compared.
 */
export async function rangeBase(repo: string, range: string): Promise<{ ok: true; ref: string } | { ok: false; detail: string }> {
  const { base, head, threeDot } = rangeEnds(range);
  if (!threeDot) return { ok: true, ref: base };
  const mb = await $`git -C ${repo} merge-base ${base} ${head}`.quiet().nothrow();
  const sha = mb.text().trim();
  if (mb.exitCode !== 0 || sha === "") return { ok: false, detail: `git merge-base ${base} ${head} found no common commit` };
  return { ok: true, ref: sha };
}

/** The two ends of a range, and whether it was written with three dots (merge-base semantics). */
export function rangeEnds(range: string): { base: string; head: string; threeDot: boolean } {
  const threeDot = range.includes("...");
  const [base = range, head = ""] = range.split(/\.{2,3}/);
  return { base, head: head === "" ? "HEAD" : head, threeDot };
}

/**
 * Attach a call-site scan to every symbol of a surface (flyingrobots#10). Pure: the same surface
 * and the same scan always give the same answer.
 *
 * A symbol the scan ran for always gets a list, empty included -- the issue's "listed with an
 * empty list, not dropped". A scan that did not run attaches nothing at all, so the wire carries
 * the stated reason rather than a column of zeroes. An unavailable surface has no symbol to look
 * up and passes through untouched.
 */
export function withCallSites(exports: Exports, scan: CallSiteScan): Exports {
  if (!exports.available) return exports;
  const attach = (s: ExportedSymbol): ExportedSymbol => {
    const sites = sitesFor(scan, s.symbol);
    // The system and the mitigation are attached here, not in the scan, because the mitigation
    // reads the symbol's declaring file and the scan is per *name*: two symbols sharing a name
    // share one site list and can honestly carry different mitigations for the same `file:line`.
    return sites === null ? s : { ...s, callSites: sites.map((site) => assignCallSite(s.file, site)) };
  };
  const s = exports.surface;
  return {
    available: true,
    surface: {
      ...s,
      added: s.added.map(attach),
      removed: s.removed.map(attach),
      signatureChanged: s.signatureChanged.map(attach),
      callSiteScan: scan,
    },
  };
}

/** Every symbol the surface names, in the order the result lists them. */
export function surfaceSymbols(surface: ExportSurface): readonly ExportedSymbol[] {
  return [...surface.added, ...surface.removed, ...surface.signatureChanged];
}

/**
 * One row per (symbol, call site) pair: what a blast-radius table is a table of
 * (flyingrobots/footprint#11). Empty when no scan has been attached, which is the same thing the
 * record says with `call_site_scan.available: false` -- not a claim that nothing is called.
 */
export function surfaceCallSiteRows(surface: ExportSurface): readonly SystemRow[] {
  const rows: SystemRow[] = [];
  for (const s of surfaceSymbols(surface)) {
    for (const site of s.callSites ?? []) rows.push({ symbol: s.symbol, site });
  }
  return rows;
}

/**
 * Run the scan for a surface's symbols and attach it. The one impure step: it reads the tracked
 * files of the working tree. An unavailable surface is returned unchanged and no tree is read.
 */
export async function attachCallSites(exports: Exports, repo: string): Promise<Exports> {
  if (!exports.available) return exports;
  const scan = await scanCallSites(repo, surfaceSymbols(exports.surface).map((s) => s.symbol));
  return withCallSites(exports, scan);
}

/**
 * The result record. Semantic content only enters the digest, so two runs compare with one
 * string. `unanalysed` is independent of `exports`: it names changed files in languages graft's
 * grammars cannot parse at all, regardless of whether graft ran or what it returned
 * (flyingrobots/footprint#12).
 */
export function exportsRecord(range: string, exports: Exports, unanalysed: readonly UnsupportedLanguage[]): Record<string, unknown> {
  const semantic = { range, exports: exportsPayload(exports), unanalysed_languages: unanalysed.map((u) => ({ ...u })) };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) };
}

function exportsPayload(exports: Exports): Record<string, unknown> {
  if (!exports.available) return { available: false, reason: { ...exports.reason } };
  const s = exports.surface;
  const scan = s.callSiteScan;
  const sites = scan.available ? surfaceSymbols(s).reduce((n, x) => n + (x.callSites?.length ?? 0), 0) : null;
  return {
    available: true,
    base: s.base,
    head: s.head,
    added: s.added.map(wire),
    removed: s.removed.map(wire),
    signature_changed: s.signatureChanged.map(wire),
    counts: {
      added: s.added.length,
      removed: s.removed.length,
      signature_changed: s.signatureChanged.length,
      // Present only when the scan ran: a count of call sites nobody looked for is not a figure.
      ...(sites === null ? {} : { call_sites: sites }),
    },
    semver_impact: s.semverImpact,
    call_site_scan: scanPayload(scan),
    // Present only when the scan ran, for the same reason `counts.call_sites` is: a grouping of
    // call sites nobody looked for is not a figure (flyingrobots/footprint#11).
    ...(scan.available ? { call_site_systems: systemsPayload(s) } : {}),
    contract: { ...GRAFT_EXPORTS_CONTRACT },
  };
}

/**
 * The grouping, with the rule named on it. The per-system counts are the grouping: every call site
 * is in exactly one system, `(unassigned)` included, so they sum to `counts.call_sites`, and the
 * system of each individual call site rides the call site itself rather than being listed twice.
 */
function systemsPayload(surface: ExportSurface): Record<string, unknown> {
  return {
    rule: SYSTEM_RULE,
    rule_detail: SYSTEM_RULE_DETAIL,
    mitigation_rule: MITIGATION_RULE,
    unassigned: UNASSIGNED_SYSTEM,
    systems: systemCounts(surfaceCallSiteRows(surface).map((r) => r.site)).map((c) => ({ system: c.system, call_sites: c.callSites })),
  };
}

/** How the call sites were found, or why they were not. Always stated, like every other section. */
function scanPayload(scan: CallSiteScan): Record<string, unknown> {
  if (!scan.available) return { available: false, method: SCAN_METHOD, reason: { ...scan.reason } };
  return {
    available: true,
    method: SCAN_METHOD,
    files_scanned: scan.filesScanned,
    files_skipped: { ...scan.skipped },
  };
}

function wire(s: ExportedSymbol): Record<string, unknown> {
  return {
    symbol: s.symbol,
    file: s.file,
    ...(s.kind === undefined ? {} : { kind: s.kind }),
    ...(s.signature === undefined ? {} : { signature: s.signature }),
    ...(s.previousSignature === undefined ? {} : { previous_signature: s.previousSignature }),
    ...(s.callSites === undefined
      ? {}
      : {
          call_sites: s.callSites.map((c) => ({
            file: c.file,
            line: c.line,
            system: c.system,
            mitigation: c.mitigation,
            mitigation_basis: c.mitigationBasis,
          })),
        }),
  };
}

// The graft adapter (flyingrobots/footprint#106): the only code that runs graft or reads its JSON.
// Not implemented yet; the bodies throw so the contract suite fails on behaviour.
import type { Exports } from "../exports.ts";
import type { StructuralReview } from "../graft.ts";
import type { GraftPort } from "../ports/index.ts";
import type { Failure, Outliner, Span } from "../symbols.ts";

const notImplemented = (): never => { throw new Error("not implemented"); };

/** Not implemented: resolves nothing yet, so the module loads and each case fails on its own. */
export async function resolveGraft(_explicit?: string): Promise<string | null> { return null; }

export interface GraftCliOptions {
  readonly timeoutMs?: number;
  readonly outlineTimeoutMs?: number;
}

export function graftCli(_location: string, _repo: string, _opts: GraftCliOptions = {}): GraftPort { return notImplemented(); }

export function decodeStructuralReview(_text: string, _label: string): StructuralReview | Failure { return notImplemented(); }
export function parseStructuralReview(_text: string): StructuralReview | null { return notImplemented(); }
export function parseExportSurface(_value: unknown): Exports { return notImplemented(); }
export function parseExportSurfaceText(_text: string): Exports { return notImplemented(); }
export function parseOutline(_text: string): readonly Span[] | Failure { return notImplemented(); }
export function graftOutliner(_graft: string, _opts: { timeoutMs?: number } = {}): Outliner & { dispose(): Failure | null; timeoutMs: number } { return notImplemented(); }

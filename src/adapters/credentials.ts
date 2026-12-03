import { findSecretShape, SECRET_PATTERNS } from "@flyingrobots/secret-shapes";
import type { CredentialDetector } from "../ports/credentials.ts";

const patterns = SECRET_PATTERNS.map(({ name, regex }) => ({ name, matches: new RegExp(regex, "g") }));
const COMMIT_FIELDS = new Set(["base_commit", "head_commit", "target_commit", "merge_base", "integration_commit", "base", "head", "checked_out_commit", "expected_commit"]);
const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Capture values for one invocation. Only detector names cross into domain evidence. */
export function credentialBoundary() {
  const captured = new Set<string>();
  let longestFirst: readonly string[] | undefined;
  function capture(text: string): readonly string[] {
    const names: string[] = [];
    for (const { name, matches } of patterns) {
      let matched = false;
      for (const [value] of text.matchAll(matches)) {
        if (value === undefined || value === "") continue;
        captured.add(value);
        if (name === "http.bearer_token") {
          const material = value.split(/\s+/, 2)[1];
          if (material !== undefined) captured.add(material);
        }
        matched = true;
      }
      if (matched) names.push(name);
    }
    if (names.length > 0) longestFirst = undefined;
    return names;
  }
  const detector: CredentialDetector = {
    inPath: (path) => findSecretShape(path) !== null,
    onAddedLine: capture,
    onHistoricalConfig: (text) => capture(text).length > 0,
  };

  function containsCapturedCredential(text: string): boolean {
    for (const value of captured) {
      if (text.includes(value)) return true;
    }
    return false;
  }

  function redactText(text: string): string {
    longestFirst ??= [...captured].sort((a, b) => b.length - a.length);
    for (const secret of longestFirst) text = text.replaceAll(secret, "credential-withheld");
    return text;
  }

  /** A test report needs unique labels when multiple redacted cases share a display name. */
  function distinctRedactor(scope: string): (text: string) => string {
    const values = [...captured].filter((value) => scope.includes(value)).sort((a, b) => b.length - a.length);
    if (values.length === 0) return (text) => text;
    // Delimiters preserve adjacent digits and keep generated labels visibly separate from source text.
    const labelFor = (prefix: string, index: number) => `${prefix}${index + 1}!`;
    let prefix = "!withheld-";
    let suffix = 0;
    while (scope.includes(prefix) || values.some((_value, index) => redactText(labelFor(prefix, index)) !== labelFor(prefix, index))) {
      prefix = `!hidden${++suffix}-`;
    }
    const labels = new Map(values.map((value, index) => [value, labelFor(prefix, index)]));
    const matches = new RegExp(values.map((value) => RegExp.escape(value)).join("|"), "g");
    return (text) => text.replace(matches, (value) => labels.get(value) ?? value);
  }

  function project(value: unknown, nullCommitIds = false, redact = redactText): { value: unknown; changed: boolean } {
    let changed = false;
    const replace = (text: string) => {
      const cleaned = redact(text);
      changed ||= cleaned !== text;
      return cleaned;
    };
    function visit(value: unknown, key?: string): unknown {
      if (typeof value === "string") {
        const cleaned = replace(value);
        return nullCommitIds && key !== undefined && COMMIT_FIELDS.has(key) && cleaned !== value && COMMIT_ID.test(value)
          ? null : cleaned;
      }
      if (Array.isArray(value)) return value.map((item) => visit(item));
      if (value !== null && typeof value === "object") {
        const assigned = new Set<string>();
        const nextSuffix = new Map<string, number>();
        const entries = Object.entries(value).map(([name, item]) => {
          const cleaned = replace(name);
          let key = cleaned;
          // Redaction can alias otherwise distinct keys. Reserve the original keys so
          // their ordinary values survive regardless of property order.
          if (cleaned !== name) {
            let suffix = nextSuffix.get(cleaned) ?? 2;
            while (Object.hasOwn(value, key) || assigned.has(key)) {
              key = `${cleaned} [${suffix}]`;
              suffix += 1;
            }
            nextSuffix.set(cleaned, suffix);
          }
          assigned.add(key);
          return [key, visit(item, name)];
        });
        return Object.fromEntries(entries);
      }
      return value;
    }
    return { value: captured.size === 0 ? value : visit(value), changed };
  }

  function invocationSecrets(inputs: readonly string[]): Record<string, string> {
    const values = [...captured].filter((value) => inputs.some((input) => input.includes(value)));
    return Object.fromEntries(values.map((value, index) => [`FOOTPRINT_MATCHED_CREDENTIAL_${index}`, value]));
  }

  return { detector, project, redactText, distinctRedactor, containsCapturedCredential, invocationSecrets, hasMatches: () => captured.size > 0 };
}

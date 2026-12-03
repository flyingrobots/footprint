import { findSecretShape, SECRET_PATTERNS } from "@flyingrobots/secret-shapes";
import type { CredentialDetector } from "../ports/credentials.ts";

const patterns = SECRET_PATTERNS.map(({ name, regex }) => ({ name, matches: new RegExp(regex, "g") }));

/** Capture values for one invocation. Only detector names cross into domain evidence. */
export function credentialBoundary() {
  const captured = new Set<string>();
  let longestFirst: readonly string[] | undefined;
  const detector: CredentialDetector = {
    inPath: (path) => findSecretShape(path) !== null,
    onAddedLine(text) {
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
    },
  };

  function redactText(text: string): string {
    longestFirst ??= [...captured].sort((a, b) => b.length - a.length);
    for (const secret of longestFirst) text = text.replaceAll(secret, "credential-withheld");
    return text;
  }

  function redact(value: unknown): unknown {
    if (captured.size === 0) return value;
    if (typeof value === "string") return redactText(value);
    if (Array.isArray(value)) return value.map(redact);
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, field]) => [redactText(key), redact(field)]));
    }
    return value;
  }

  return { detector, redact, redactText, hasMatches: () => captured.size > 0 };
}

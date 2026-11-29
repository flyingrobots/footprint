// The scan behind test/architecture.test.ts (flyingrobots/footprint#103): which of the
// architecture rules a source file breaks. Pure, so the allowlist can be generated from it.

export type Rule = "process" | "fs" | "emit" | "clock" | "env" | "random" | "host" | "unknown" | "record" | "cast";

/** What a logic module may not do. Each is checked on the source with comments and strings removed. */
/**
 * Each rule matches the code (comments and string text removed), the module names the file
 * imports, or both: `node:fs` is an import, `Bun.file(` is code.
 */
export const RULES: Readonly<Record<Rule, { readonly says: string; readonly pattern?: RegExp; readonly module?: RegExp }>> = {
  process: { says: "starts a process", module: /^(node:)?child_process$/, pattern: /\bBun\.spawn(Sync)?\b|\bBun\.\$|(^|[^\w$.])\$`/ },
  fs: { says: "touches the filesystem", module: /^(node:)?fs(\/promises)?$/, pattern: /\bBun\.(file|write)\(/ },
  emit: { says: "writes output through parley-emit", module: /^@flyingrobots\/parley-emit$/ },
  clock: { says: "reads the clock", pattern: /\bDate\.now\(|\bnew Date\(/ },
  env: { says: "reads the environment", pattern: /\bprocess\.env\b/ },
  random: { says: "draws randomness", pattern: /\bMath\.random\(|\brandom(Bytes|UUID)\b|\bgetRandomValues\b/ },
  host: { says: "controls the host process", pattern: /\bprocess\.(kill|exit|pid|cwd|on|platform)\b/ },
  unknown: { says: "holds an unknown value outside a catch", pattern: /\bunknown\b/ },
  record: { says: "builds an untyped record", pattern: /Record<string,\s*unknown>/ },
  cast: { says: "casts with `as`", pattern: /\bas\s+(?!const\b)[A-Za-z_{[(]/ },
};

/**
 * The source with comments, string and template text, and `catch (x: unknown)` removed, and with
 * import and export clauses dropped (`import { a as b }` is a rename, not a cast). A template's
 * `${...}` holes are kept, since code runs there.
 */
export function code(text: string): string {
  let out = "";
  let i = 0;
  const holes: number[] = [];
  while (i < text.length) {
    const c = text[i]!, n = text[i + 1];
    if (c === "/" && n === "/") { while (i < text.length && text[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") { const end = text.indexOf("*/", i + 2); i = end < 0 ? text.length : end + 2; out += " "; continue; }
    if (c === '"' || c === "'") {
      i++;
      while (i < text.length && text[i] !== c && text[i] !== "\n") i += text[i] === "\\" ? 2 : 1;
      i++; out += `${c}${c}`; continue;
    }
    if (c === "`" || (c === "}" && holes.length > 0 && holes.at(-1) === 0)) {
      if (c === "}") holes.pop();
      i++;
      while (i < text.length && text[i] !== "`") {
        if (text[i] === "\\") { i += 2; continue; }
        if (text[i] === "$" && text[i + 1] === "{") { i += 2; holes.push(0); break; }
        i++;
      }
      if (text[i] === "`") i++;
      out += "``"; continue;
    }
    if (holes.length > 0) {
      if (c === "{") holes[holes.length - 1]!++;
      if (c === "}") holes[holes.length - 1]!--;
    }
    out += c; i++;
  }
  return out
    .replace(/catch\s*\(\s*\w+\s*:\s*unknown\s*\)/g, "catch (e)")
    .replace(/^\s*(import|export)\b[^;]*\bfrom\b[^;]*;/gms, "");
}

/** Which rules a file breaks. */
export function offences(source: string): Rule[] {
  const c = code(source);
  const mods = modules(source);
  return (Object.keys(RULES) as Rule[]).filter((r) => {
    const { pattern, module } = RULES[r];
    return (pattern !== undefined && pattern.test(c)) || (module !== undefined && mods.some((m) => module.test(m)));
  });
}

/** The module names a file imports, statically, dynamically or by require. */
export function modules(source: string): string[] {
  const names: string[] = [];
  for (const m of source.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']|\brequire\(\s*["']([^"']+)["']/g)) names.push((m[1] ?? m[2])!);
  return names;
}


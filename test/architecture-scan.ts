// The scan behind test/architecture.test.ts (flyingrobots/footprint#103): which architecture rules
// a source file breaks, and how often. It walks the TypeScript syntax tree, so comments, strings,
// templates and regular expressions are never mistaken for code, and code inside them is never
// missed. Pure: the allowlist is generated from it.
import ts from "typescript";

export type Rule =
  | "process" | "fs" | "network" | "emit" | "output" | "clock" | "env" | "random" | "host"
  | "decode" | "unknown" | "record" | "cast" | "any" | "dynamic-import";

export const SAYS: Readonly<Record<Rule, string>> = {
  process: "starts a process",
  fs: "touches the filesystem",
  network: "opens a network connection",
  emit: "imports parley-emit",
  output: "writes to stdout or stderr",
  clock: "reads the clock or sets a timer",
  env: "reads the environment or the command line",
  random: "draws randomness",
  host: "controls or inspects the host process",
  decode: "parses or encodes JSON",
  unknown: "holds an unknown value outside a catch",
  record: "builds a Record<string, unknown>",
  cast: "casts with `as` or `<T>`",
  any: "uses `any`",
  "dynamic-import": "imports a module whose name is not a literal",
};

/** A module, by name, and the rule importing it breaks. `bun` is judged by what is imported from it. */
const MODULES: ReadonlyArray<readonly [RegExp, Rule]> = [
  [/^(node:)?child_process$/, "process"],
  [/^(node:)?(fs|fs\/promises)$/, "fs"],
  [/^(node:)?os$/, "env"],
  [/^(node:)?(net|http|https|http2|dgram|tls|dns|worker_threads|cluster)$/, "network"],
  [/^(node:)?(module|vm)$/, "dynamic-import"],
  [/^@flyingrobots\/parley-emit$/, "emit"],
];

/** What a name exported by `bun`, or a member of the `Bun` global, does. */
const BUN: Readonly<Record<string, Rule>> = {
  $: "process", spawn: "process", spawnSync: "process", which: "process",
  file: "fs", write: "fs", env: "env", nanoseconds: "clock", sleep: "clock", sleepSync: "clock",
  serve: "network", connect: "network", listen: "network",
};

/** Members of a global object, by `object.member`, and the rule reading them breaks. */
const MEMBERS: Readonly<Record<string, Rule>> = {
  "process.env": "env", "process.argv": "env", "process.argv0": "env", "process.execArgv": "env",
  "process.exit": "host", "process.kill": "host", "process.pid": "host", "process.ppid": "host",
  "process.cwd": "host", "process.chdir": "host", "process.on": "host", "process.once": "host",
  "process.platform": "host", "process.binding": "host", "process.exitCode": "host",
  "process.hrtime": "clock", "process.uptime": "clock",
  "process.stdout": "output", "process.stderr": "output", "process.stdin": "output",
  "import.meta.env": "env",
  "Date.now": "clock", "performance.now": "clock", "Temporal.Now": "clock",
  "Math.random": "random", "crypto.randomUUID": "random", "crypto.getRandomValues": "random",
  "JSON.parse": "decode", "JSON.stringify": "decode",
};

/** Globals that are IO when called. */
const CALLS: Readonly<Record<string, Rule>> = {
  setTimeout: "clock", setInterval: "clock", setImmediate: "clock", queueMicrotask: "clock",
  fetch: "network", require: "dynamic-import",
};

/** `a.b.c` for a chain of property accesses, element accesses with a literal key, `globalThis.` dropped. */
function dotted(node: ts.Node): string | null {
  if (ts.isIdentifier(node)) return node.text;
  if (node.kind === ts.SyntaxKind.ThisKeyword) return "this";
  if (ts.isMetaProperty(node)) return `${ts.tokenToString(node.keywordToken)}.${node.name.text}`;
  if (ts.isPropertyAccessExpression(node)) {
    const left = dotted(node.expression);
    return left === null ? null : `${left}.${node.name.text}`.replace(/^globalThis\./, "");
  }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    const left = dotted(node.expression);
    return left === null ? null : `${left}.${node.argumentExpression.text}`.replace(/^globalThis\./, "");
  }
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) return dotted(node.expression);
  return null;
}

function moduleRule(name: string): Rule | null {
  for (const [pattern, rule] of MODULES) if (pattern.test(name)) return rule;
  return null;
}

function inCatchClause(node: ts.Node): boolean {
  const decl = node.parent;
  return decl !== undefined && ts.isVariableDeclaration(decl) && decl.type === node && ts.isCatchClause(decl.parent);
}

/** How many times a file breaks each rule. */
export function offences(source: string, fileName = "x.ts"): Partial<Record<Rule, number>> {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found: Partial<Record<Rule, number>> = {};
  const hit = (rule: Rule) => { found[rule] = (found[rule] ?? 0) + 1; };
  // Names an import binds to IO, so each use counts as well as the import: a second spawn through
  // the same import is a second offence.
  const locals = new Map<string, Rule>();
  const namespaces = new Map<string, Rule>();

  const fromModule = (specifier: ts.Expression, names: readonly string[], bound: readonly (readonly [string, string])[] = [], namespace?: string) => {
    if (!ts.isStringLiteralLike(specifier)) { hit("dynamic-import"); return; }
    if (specifier.text === "bun") {
      for (const n of names) { const r = BUN[n]; if (r !== undefined) hit(r); }
      for (const [imported, local] of bound) { const r = BUN[imported]; if (r !== undefined) locals.set(local, r); }
      return;
    }
    const rule = moduleRule(specifier.text);
    if (rule === null) return;
    hit(rule);
    for (const [, local] of bound) locals.set(local, rule);
    if (namespace !== undefined) namespaces.set(namespace, rule);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const names: string[] = [];
      const bound: (readonly [string, string])[] = [];
      let namespace: string | undefined;
      const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
      const typeOnly = (clause?.isTypeOnly ?? false) || (ts.isExportDeclaration(node) && node.isTypeOnly);
      const bindings = clause?.namedBindings ?? (ts.isExportDeclaration(node) ? node.exportClause : undefined);
      if (bindings !== undefined && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))) {
        for (const e of bindings.elements) {
          if (e.isTypeOnly) continue;
          names.push((e.propertyName ?? e.name).text);
          if (ts.isImportDeclaration(node)) bound.push([(e.propertyName ?? e.name).text, e.name.text]);
        }
      } else if (bindings !== undefined) {
        names.push("$", "spawn", "file", "env");
        if (ts.isNamespaceImport(bindings)) namespace = bindings.name.text;
      }
      if (clause?.name !== undefined) bound.push(["default", clause.name.text]);
      if (node.moduleSpecifier !== undefined && !typeOnly) fromModule(node.moduleSpecifier, names, bound, namespace);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      fromModule(node.moduleReference.expression, ["$", "spawn", "file", "env"]);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg === undefined || !ts.isStringLiteralLike(arg)) hit("dynamic-import");
      else fromModule(arg, ["$", "spawn", "file", "env"]);
    } else if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && locals.has(node.tag.text)) {
      hit(locals.get(node.tag.text)!);
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && locals.has(node.expression.text)) {
      hit(locals.get(node.expression.text)!);
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (name === "require" && node.arguments[0] !== undefined && ts.isStringLiteralLike(node.arguments[0])) fromModule(node.arguments[0], ["$", "spawn", "file", "env"]);
      else if (name === "Date") hit("clock");
      else if (CALLS[name] !== undefined) hit(CALLS[name]!);
      else if (name === "createRequire") hit("dynamic-import");
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Date" && (node.arguments?.length ?? 0) === 0) {
      hit("clock");
    } else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const path = dotted(node);
      // Each access in a chain is judged on its own path, so `process.env.HOME` counts once, at
      // `process.env`, and `Bun.env.HOME` at `Bun.env`.
      if (path !== null) {
        const [object, member] = [path.slice(0, path.lastIndexOf(".")), path.slice(path.lastIndexOf(".") + 1)];
        if (MEMBERS[path] !== undefined) hit(MEMBERS[path]!);
        else if (namespaces.has(object)) hit(namespaces.get(object)!);
        else if (object === "Bun" && BUN[member] !== undefined) hit(BUN[member]!);
        else if (object === "console") hit("output");
      }
    } else if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer !== undefined) {
      const from = dotted(node.initializer);
      if (from === "process" || from === "Bun" || from === "console") {
        for (const e of node.name.elements) {
          const member = (e.propertyName !== undefined && ts.isIdentifier(e.propertyName) ? e.propertyName : e.name);
          if (!ts.isIdentifier(member)) continue;
          const rule = from === "Bun" ? BUN[member.text] : from === "console" ? "output" : MEMBERS[`process.${member.text}`];
          if (rule !== undefined) hit(rule);
        }
      }
    } else if (node.kind === ts.SyntaxKind.UnknownKeyword) {
      if (!inCatchClause(node)) hit("unknown");
    } else if (node.kind === ts.SyntaxKind.AnyKeyword) {
      hit("any");
    } else if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text === "Record") {
      const [k, v] = node.typeArguments ?? [];
      if (k !== undefined && v !== undefined && k.kind === ts.SyntaxKind.StringKeyword && v.kind === ts.SyntaxKind.UnknownKeyword) hit("record");
    } else if (ts.isAsExpression(node)) {
      const t = node.type;
      if (!(ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && t.typeName.text === "const")) hit("cast");
    } else if (ts.isTypeAssertionExpression(node)) {
      hit("cast");
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/**
 * What a port file holds that is not a type: a port is interfaces and type aliases, imported and
 * exported as types, and nothing that runs.
 */
export function notTypes(source: string, fileName = "x.ts"): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const bad: string[] = [];
  for (const s of file.statements) {
    const line = file.getLineAndCharacterOfPosition(s.getStart()).line + 1;
    if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) continue;
    if (ts.isImportDeclaration(s)) {
      const c = s.importClause;
      const typeOnly = c !== undefined && (c.isTypeOnly || (c.name === undefined && c.namedBindings !== undefined && ts.isNamedImports(c.namedBindings) && c.namedBindings.elements.every((e) => e.isTypeOnly)));
      if (!typeOnly) bad.push(`line ${line}: an import that is not \`import type\``);
      continue;
    }
    if (ts.isExportDeclaration(s)) {
      const typeOnly = s.isTypeOnly || (s.exportClause !== undefined && ts.isNamedExports(s.exportClause) && s.exportClause.elements.every((e) => e.isTypeOnly));
      if (!typeOnly) bad.push(`line ${line}: an export that is not \`export type\``);
      continue;
    }
    bad.push(`line ${line}: ${ts.SyntaxKind[s.kind]}`);
  }
  return bad;
}

// The scan behind test/architecture.test.ts (flyingrobots/footprint#103): which architecture rules
// a source file breaks, and how often. It walks the TypeScript syntax tree, so comments, strings,
// templates and regular expressions are never mistaken for code, and code inside them is never
// missed. Pure: the allowlist is generated from it.
//
// What counts: every reference, as a value, to something that does IO. That is a name an IO import
// binds (`readFileSync`, a namespace `fs`, Bun's `$`), or an IO global (`process`, `Bun`,
// `console`, `fetch`, `setTimeout`). A use through a known member (`process.env`, `Bun.spawn`)
// counts once, as that member. An alias, a `.bind` or passing the name along counts as a use too,
// so new IO cannot be added to an allowlisted module without its count rising. Nothing inside a
// type counts.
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
  "dynamic-import": "imports or evaluates code by a name that is not a literal",
};

/** A module, by name, and the rule its IO names break. Modules judged member by member are below. */
const MODULES: ReadonlyArray<readonly [RegExp, Rule]> = [
  [/^(node:)?child_process$/, "process"],
  [/^(node:)?(fs|fs\/promises)$/, "fs"],
  [/^bun:sqlite$/, "fs"],
  [/^(node:)?os$/, "env"],
  [/^(node:)?(net|http|https|http2|dgram|tls|dns|worker_threads|cluster)$/, "network"],
  [/^(node:)?(readline|tty)$/, "output"],
  [/^(node:)?(module|vm)$/, "dynamic-import"],
  [/^bun:ffi$/, "host"],
  [/^@flyingrobots\/parley-emit$/, "emit"],
];

/** The global objects whose members are judged one by one, and what a use not listed below breaks. */
const OBJECTS: Readonly<Record<string, Rule | null>> = {
  process: "host", Bun: "host", console: "output", performance: "clock", Temporal: "clock",
  crypto: null, Date: null, Math: null, JSON: null,
};

/** A known member of a global object, and the rule using it breaks. */
const MEMBERS: Readonly<Record<string, Rule>> = {
  "process.env": "env", "process.argv": "env", "process.argv0": "env", "process.execArgv": "env",
  "process.hrtime": "clock", "process.uptime": "clock",
  "process.stdout": "output", "process.stderr": "output", "process.stdin": "output", "process.emitWarning": "output",
  "Bun.$": "process", "Bun.spawn": "process", "Bun.spawnSync": "process", "Bun.which": "process",
  "Bun.file": "fs", "Bun.write": "fs", "Bun.Glob": "fs", "Bun.env": "env", "Bun.argv": "env",
  "Bun.stdout": "output", "Bun.stderr": "output", "Bun.stdin": "output",
  "Bun.nanoseconds": "clock", "Bun.sleep": "clock", "Bun.sleepSync": "clock",
  "Bun.serve": "network", "Bun.connect": "network", "Bun.listen": "network",
  "Bun.randomUUIDv7": "random",
  "performance.now": "clock", "Temporal.Now": "clock",
  "Date.now": "clock", "Math.random": "random",
  "crypto.randomUUID": "random", "crypto.getRandomValues": "random", "crypto.randomBytes": "random",
  "crypto.randomInt": "random", "crypto.randomFillSync": "random",
  "JSON.parse": "decode", "JSON.stringify": "decode",
  "import.meta.env": "env",
};

/** Global functions that are IO by name, called or not. */
const FUNCTIONS: Readonly<Record<string, Rule>> = {
  setTimeout: "clock", setInterval: "clock", setImmediate: "clock", queueMicrotask: "clock",
  fetch: "network", eval: "dynamic-import", Function: "dynamic-import",
};

/** Modules whose imports are judged by the member they name, as if read from a global object. */
const OBJECT_MODULES: Readonly<Record<string, string>> = { bun: "Bun", process: "process", crypto: "crypto" };

/** Members of `Bun` that compute and do no IO, so they are not the `host` an unlisted member is. */
const PURE_BUN = new Set(["fileURLToPath", "pathToFileURL", "escapeHTML", "deepEquals", "deepMatch", "inspect", "hash", "CryptoHasher", "version", "revision", "stringWidth", "semver"]);

const memberRule = (object: string, member: string): Rule | null =>
  object === "Bun" && PURE_BUN.has(member) ? null : MEMBERS[`${object}.${member}`] ?? OBJECTS[object] ?? null;

function moduleRule(name: string): Rule | null {
  for (const [pattern, rule] of MODULES) if (pattern.test(name)) return rule;
  return null;
}

/** `a.b.c` for a chain of property accesses and literal element accesses, with `globalThis.` dropped. */
function dotted(node: ts.Node): string | null {
  if (ts.isIdentifier(node)) return node.text;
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

/** Whether a node sits inside a type, where nothing runs. */
function inType(node: ts.Node): boolean {
  for (let n = node.parent; n !== undefined; n = n.parent) {
    if (ts.isTypeNode(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) return true;
    if (ts.isExpressionWithTypeArguments(n) && n.parent !== undefined && ts.isHeritageClause(n.parent)) return true;
    if (ts.isStatement(n) || ts.isSourceFile(n)) return false;
  }
  return false;
}

/** Whether an identifier is read as a value here, rather than declared, named as a key, or imported. */
function isValueReference(id: ts.Identifier): boolean {
  const p = id.parent;
  if (p === undefined) return false;
  if ((ts.isPropertyAccessExpression(p) || ts.isQualifiedName(p)) && (ts.isPropertyAccessExpression(p) ? p.name : p.right) === id) return false;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p) || ts.isImportEqualsDeclaration(p)) return false;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodSignature(p) || ts.isEnumMember(p) || ts.isGetAccessor(p) || ts.isSetAccessor(p)) && p.name === id) return false;
  if (ts.isBindingElement(p) && (p.name === id || p.propertyName === id)) return false;
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p) || ts.isTypeParameterDeclaration(p)) && p.name === id) return false;
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false;
  return !inType(id);
}

function inCatchClause(node: ts.Node): boolean {
  const decl = node.parent;
  return decl !== undefined && ts.isVariableDeclaration(decl) && decl.type === node && ts.isCatchClause(decl.parent);
}

/** How many times a file breaks each rule. */
export function offences(source: string, fileName = "x.ts"): Partial<Record<Rule, number>> {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found: Partial<Record<Rule, number>> = {};
  const hit = (rule: Rule | null | undefined) => { if (rule) found[rule] = (found[rule] ?? 0) + 1; };
  /** A name an IO import binds, and what using it breaks. */
  const locals = new Map<string, Rule>();
  /** A name an import binds to a global object (`import B from "bun"`), by the object it stands for. */
  const aliases = new Map<string, string>();

  /** Record what an import or re-export brings in; the module itself counts once when it is IO. */
  const fromModule = (specifier: ts.Expression, named: readonly (readonly [string, string | null])[], whole: string | null) => {
    if (!ts.isStringLiteralLike(specifier)) { hit("dynamic-import"); return; }
    const name = specifier.text.replace(/^node:/, "");
    const object = OBJECT_MODULES[name];
    if (object !== undefined) {
      for (const [imported, local] of named) {
        const rule = memberRule(object, imported);
        if (rule === null) continue;
        hit(rule);
        if (local !== null) locals.set(local, rule);
      }
      if (whole !== null) { aliases.set(whole, object); hit(OBJECTS[object]); }
      return;
    }
    const rule = moduleRule(specifier.text);
    if (rule === null) return;
    hit(rule);
    for (const [, local] of named) if (local !== null) locals.set(local, rule);
    if (whole !== null) locals.set(whole, rule);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const c = node.importClause;
      if (c === undefined) { fromModule(node.moduleSpecifier, [], null); return; }
      if (c.isTypeOnly) return;
      const named: (readonly [string, string])[] = [];
      let whole: string | null = c.name?.text ?? null;
      if (c.namedBindings !== undefined && ts.isNamespaceImport(c.namedBindings)) whole = c.namedBindings.name.text;
      if (c.namedBindings !== undefined && ts.isNamedImports(c.namedBindings)) {
        for (const e of c.namedBindings.elements) if (!e.isTypeOnly) named.push([(e.propertyName ?? e.name).text, e.name.text]);
      }
      if (named.length > 0 || whole !== null) fromModule(node.moduleSpecifier, named, whole);
      return;
    }
    if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly || node.moduleSpecifier === undefined) { ts.forEachChild(node, visit); return; }
      const c = node.exportClause;
      if (c === undefined || ts.isNamespaceExport(c)) { fromModule(node.moduleSpecifier, [], "*"); return; }
      const named = c.elements.filter((e) => !e.isTypeOnly).map((e) => [(e.propertyName ?? e.name).text, null] as const);
      if (named.length > 0) fromModule(node.moduleSpecifier, named, null);
      return;
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      fromModule(node.moduleReference.expression, [], node.name.text);
      return;
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg === undefined || !ts.isStringLiteralLike(arg)) hit("dynamic-import");
      else fromModule(arg, [], "*");
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require") {
      const arg = node.arguments[0];
      if (arg === undefined || !ts.isStringLiteralLike(arg)) hit("dynamic-import");
      else fromModule(arg, [], "*");
      return;
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Date") {
      hit("clock");
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Date" && (node.arguments?.length ?? 0) === 0) {
      hit("clock");
    } else if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && !inType(node)) {
      // A member access is judged where it leaves its object: `process.env.HOME` at `process.env`.
      const path = dotted(node);
      if (path === "import.meta.env") hit("env");
      else if (path !== null) {
        const segments = path.split(".");
        const root = aliases.get(segments[0]!) ?? segments[0]!;
        if (segments.length === 2 && (root in OBJECTS)) {
          hit(memberRule(root, segments[1]!));
          ts.forEachChild(node, (child) => { if (child !== node.expression) visit(child); });
          return;
        }
        if (segments.length === 1 && dotted(node.expression) === "globalThis") {
          // `globalThis.process`, `globalThis.fetch`: the global itself, read as a value.
          const name = segments[0]!;
          if (name in OBJECTS) hit(OBJECTS[name]);
          else hit(FUNCTIONS[name]);
          return;
        }
      } else if (ts.isElementAccessExpression(node)) {
        // `process[k]`: a member no one can name, of an IO object.
        const object = dotted(node.expression);
        if (object !== null && (aliases.get(object) ?? object) in OBJECTS) {
          hit(OBJECTS[aliases.get(object) ?? object] ?? "host");
          ts.forEachChild(node.argumentExpression, visit);
          return;
        }
      }
    } else if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer !== undefined) {
      const from = dotted(node.initializer);
      const root = from === null ? null : (aliases.get(from) ?? from);
      if (root !== null && root in OBJECTS) {
        for (const e of node.name.elements) {
          const member = e.propertyName ?? e.name;
          if (ts.isIdentifier(member)) hit(memberRule(root, member.text));
        }
        return;
      }
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isObjectLiteralExpression(node.left)) {
      const from = dotted(node.right);
      const root = from === null ? null : (aliases.get(from) ?? from);
      if (root !== null && root in OBJECTS) {
        for (const p of node.left.properties) if (p.name !== undefined && ts.isIdentifier(p.name)) hit(memberRule(root, p.name.text));
        return;
      }
    } else if (ts.isIdentifier(node) && isValueReference(node)) {
      // A name read as a value, not through a member: an alias, a `.bind`, an argument, a call.
      const name = node.text;
      if (locals.has(name)) hit(locals.get(name));
      else if (aliases.has(name)) hit(OBJECTS[aliases.get(name)!] ?? "host");
      else if (name in OBJECTS && OBJECTS[name] !== null) hit(OBJECTS[name]);
      else if (FUNCTIONS[name] !== undefined) hit(FUNCTIONS[name]);
    } else if (node.kind === ts.SyntaxKind.UnknownKeyword) {
      if (!inCatchClause(node)) hit("unknown");
    } else if (node.kind === ts.SyntaxKind.AnyKeyword) {
      hit("any");
    } else if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text === "Record") {
      const [k, v] = node.typeArguments ?? [];
      if (k !== undefined && v !== undefined && k.kind === ts.SyntaxKind.StringKeyword && v.kind === ts.SyntaxKind.UnknownKeyword) hit("record");
    } else if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      const t = node.type;
      if (!(ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && t.typeName.text === "const")) hit("cast");
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/**
 * What a port file holds that is not a type: a port is interfaces and type aliases, imported and
 * exported as types, and nothing that runs. An import with no names still loads its module, so it
 * is not a type import.
 */
export function notTypes(source: string, fileName = "x.ts"): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const bad: string[] = [];
  for (const s of file.statements) {
    const line = file.getLineAndCharacterOfPosition(s.getStart()).line + 1;
    if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) continue;
    if (ts.isImportDeclaration(s)) {
      const c = s.importClause;
      const named = c?.namedBindings !== undefined && ts.isNamedImports(c.namedBindings) ? c.namedBindings.elements : undefined;
      const typeOnly = c !== undefined && (c.isTypeOnly || (c.name === undefined && named !== undefined && named.length > 0 && named.every((e) => e.isTypeOnly)));
      if (!typeOnly) bad.push(`line ${line}: an import that is not \`import type\``);
      continue;
    }
    if (ts.isExportDeclaration(s)) {
      const named = s.exportClause !== undefined && ts.isNamedExports(s.exportClause) ? s.exportClause.elements : undefined;
      const typeOnly = s.isTypeOnly || (named !== undefined && named.length > 0 && named.every((e) => e.isTypeOnly));
      if (!typeOnly) bad.push(`line ${line}: an export that is not \`export type\``);
      continue;
    }
    bad.push(`line ${line}: ${ts.SyntaxKind[s.kind]}`);
  }
  return bad;
}

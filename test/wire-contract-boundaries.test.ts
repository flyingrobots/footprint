import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, setDefaultTimeout, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { z } from "zod";
import fixture from "./fixtures/wire-contract-boundaries.json" with { type: "json" };

setDefaultTimeout(0);

// Captured at d8e5fa23 from a synthetic Git change covering a dependency,
// added configuration reads, and a persisted-format edit. The offline run
// omitted graft and gh. A second run supplied graft and the fake gh fixture.
// The comment record came from the real CLI via the same fake gh fixture.
const captured = new Map(fixture.captured.map((record) => [record._schema.id, record]));
const withEvidence = new Map(fixture.withEvidence.map((record) => [record._schema.id, record]));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const validators = new Map([...captured.keys()].map((id) => {
  const schema = JSON.parse(readFileSync(join(import.meta.dir, "../schemas", `${id}.schema.json`), "utf8"));
  return [id, ajv.compile(schema)];
}));
const generatedValidators = new Map<string, Promise<z.ZodType>>();

function generatedValidator(id: string): Promise<z.ZodType> {
  const existing = generatedValidators.get(id);
  if (existing !== undefined) return existing;
  const load = async () => {
    const path = pathToFileURL(join(import.meta.dir, "../src/adapters/wire-contracts", `${id}.generated.zod.ts`));
    const module: unknown = await import(path.href);
    if (typeof module !== "object" || module === null || !("Wire" in module)
        || !(module.Wire instanceof z.ZodType)) {
      throw new Error(`Generated validator for ${id} must export Wire`);
    }
    return module.Wire;
  };
  const pending = load();
  generatedValidators.set(id, pending);
  return pending;
}

function findContainer(record: object, path: readonly (string | number)[]): object {
  let current = record;
  for (const key of path) {
    const next: unknown = Reflect.get(current, key);
    if (typeof next !== "object" || next === null) {
      throw new Error(`Wire boundary fixture has no container at ${path.join(".")}`);
    }
    current = next;
  }
  return current;
}

for (const { id, label, expected, withEvidence: available, changes } of fixture.cases) {
  test(`${id}: ${label}`, async () => {
    const source = (available ? withEvidence : captured).get(id);
    const validate = validators.get(id);
    if (source === undefined || validate === undefined) {
      throw new Error(`Wire boundary fixture has no published record or schema for ${id}`);
    }
    const record = structuredClone(source);
    for (const change of changes) {
      const key = change.path.at(-1);
      if (key === undefined) throw new Error("Wire boundary mutation has an empty path");
      const container = findContainer(record, change.path.slice(0, -1));
      if ("value" in change) Reflect.set(container, key, change.value);
      else Reflect.deleteProperty(container, key);
    }
    const accepted = validate(record);
    if (accepted !== expected) {
      throw new Error(`Expected ${expected}, got ${accepted}: ${ajv.errorsText(validate.errors)}`);
    }
    const generated = await generatedValidator(id);
    const parsed = generated.safeParse(record);
    if (parsed.success !== expected) {
      throw new Error(`Generated validator expected ${expected}: ${parsed.error?.message ?? "accepted"}`);
    }
    if (parsed.success) expect(parsed.data).toEqual(record);
  });
}

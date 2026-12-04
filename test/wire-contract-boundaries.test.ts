import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, setDefaultTimeout, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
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
const validators = new Map<string, ReturnType<typeof ajv.compile>>();

function publishedValidator(id: string) {
  const existing = validators.get(id);
  if (existing !== undefined) return existing;
  const schema = JSON.parse(readFileSync(join(import.meta.dir, "../schemas", `${id}.schema.json`), "utf8"));
  const validator = ajv.compile(schema);
  validators.set(id, validator);
  return validator;
}

test("the production registry covers every captured wire contract", async () => {
  const { generatedValidators } = await import("../src/adapters/wire-contracts/validators.ts");
  for (const id of captured.keys()) expect(generatedValidators.has(id)).toBe(true);
});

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

function boundaryRecord({ id, withEvidence: available, changes }: typeof fixture.cases[number]) {
  const source = (available ? withEvidence : captured).get(id);
  if (source === undefined) throw new Error(`Wire boundary fixture has no capture for ${id}`);
  const record = structuredClone(source);
  for (const change of changes) {
    const key = change.path.at(-1);
    if (key === undefined) throw new Error("Wire boundary mutation has an empty path");
    const container = findContainer(record, change.path.slice(0, -1));
    if ("value" in change) Reflect.set(container, key, change.value);
    else Reflect.deleteProperty(container, key);
  }
  return record;
}

for (const fixtureCase of fixture.cases) {
  const { id, label, expected } = fixtureCase;
  test(`${id}: ${label} (published AJV)`, () => {
    const validate = publishedValidator(id);
    const accepted = validate(boundaryRecord(fixtureCase));
    if (accepted !== expected) {
      throw new Error(`Expected ${expected}, got ${accepted}: ${ajv.errorsText(validate.errors)}`);
    }
  });
  test(`${id}: ${label} (production Zod)`, async () => {
    const { generatedValidators } = await import("../src/adapters/wire-contracts/validators.ts");
    const validator = generatedValidators.get(id);
    if (validator === undefined) throw new Error(`Missing production validator for ${id}`);
    const record = boundaryRecord(fixtureCase);
    const parsed = validator.safeParse(record);
    if (parsed.success !== expected) {
      throw new Error(`Generated validator expected ${expected}: ${parsed.error?.message ?? "accepted"}`);
    }
    if (parsed.success) expect(parsed.data).toEqual(record);
  });
}

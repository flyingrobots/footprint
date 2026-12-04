import { z as $z } from "zod";
const $ownFields = (value: unknown): unknown => typeof value === "object" && value !== null && !globalThis.Array.isArray(value) ? new globalThis.Proxy(globalThis.Object.create(null), {
	get: (_target, key) => globalThis.Object.hasOwn(value, key) ? globalThis.Reflect.get(value, key) : undefined,
	has: (_target, key) => globalThis.Object.hasOwn(value, key),
	ownKeys: () => globalThis.Object.getOwnPropertyNames(value),
	getOwnPropertyDescriptor: (_target, key) => globalThis.Object.hasOwn(value, key) ? {
		configurable: true,
		enumerable: true
	} : undefined
}) : value;
const $preserve = <T extends $z.ZodType>(schema: T, check: (value: unknown) => boolean) => $z.custom<$z.output<T>>((value: unknown): boolean => schema.safeParse(value).success && check(value));
const $contract = $preserve($z.preprocess($ownFields, $z.strictObject({
	["event"]: $z.literal("result"),
	["t"]: $z.number().min(0).refine(globalThis.Number.isInteger),
	["seq"]: $z.number().min(1).refine(globalThis.Number.isInteger),
	["run"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["pull_request"]: $z.number().min(1).refine(globalThis.Number.isInteger),
	["action"]: $z.union([$z.literal("created"), $z.literal("updated")]),
	["adopted"]: $z.boolean(),
	["dry_run"]: $z.boolean(),
	["comment"]: $z.preprocess($ownFields, $z.strictObject({
		["id"]: $z.number().refine(globalThis.Number.isInteger).nullable(),
		["url"]: $z.string().nullable()
	})),
	["head_sha"]: $z.string().regex(globalThis.RegExp("^[0-9a-f]{7}$", "u")),
	["row"]: $z.preprocess($ownFields, $z.strictObject({
		["timestamp"]: $z.string().regex(globalThis.RegExp("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$", "u")),
		["sha"]: $z.string().regex(globalThis.RegExp("^[0-9a-f]{7}$", "u")),
		["change"]: $z.string(),
		["reason"]: $z.string(),
		["remarks"]: $z.string()
	})),
	["changelog"]: $z.preprocess($ownFields, $z.strictObject({
		["rows"]: $z.number().min(1).refine(globalThis.Number.isInteger),
		["carried"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["dropped"]: $z.number().min(0).refine(globalThis.Number.isInteger)
	})),
	["chars"]: $z.number().min(1).refine(globalThis.Number.isInteger),
	["limit"]: $z.literal(65536),
	["_schema"]: $z.preprocess($ownFields, $z.strictObject({
		["id"]: $z.literal("footprint.comment"),
		["version"]: $z.literal("1.0.0")
	}))
})), (value: unknown): boolean => true);
export { $contract as Wire };

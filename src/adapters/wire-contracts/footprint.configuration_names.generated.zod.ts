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
	["range"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["base_commit"]: $z.string().regex(globalThis.RegExp("^(?:[0-9a-f]{40}|[0-9a-f]{64})$", "u")).nullable(),
	["head_commit"]: $z.string().regex(globalThis.RegExp("^(?:[0-9a-f]{40}|[0-9a-f]{64})$", "u")).nullable(),
	["names"]: $z.array($z.preprocess($ownFields, $z.strictObject({
		["name"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["kind"]: $z.union([$z.literal("environment"), $z.literal("flag")]),
		["novelty"]: $z.union([$z.literal("new"), $z.literal("unconfirmed")]),
		["reads"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["line"]: $z.number().min(1).refine(globalThis.Number.isInteger)
		}))).min(1),
		["mentions"]: $z.preprocess($ownFields, $z.strictObject({
			["status"]: $z.union([
				$z.literal("available"),
				$z.literal("partial"),
				$z.literal("unavailable")
			]),
			["files"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1))
		}))
	}))),
	["limitations"]: $z.array($z.preprocess($ownFields, $z.strictObject({
		["stage"]: $z.union([
			$z.literal("added"),
			$z.literal("base"),
			$z.literal("mentions")
		]),
		["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional()
	}))),
	["markdown"]: $z.string().optional(),
	["digest"]: $z.string().regex(globalThis.RegExp("^[0-9a-f]{64}$", "u")),
	["_schema"]: $z.preprocess($ownFields, $z.strictObject({
		["id"]: $z.literal("footprint.configuration_names"),
		["version"]: $z.literal("1.0.0")
	}))
})), (value: unknown): boolean => true);
export { $contract as Wire };

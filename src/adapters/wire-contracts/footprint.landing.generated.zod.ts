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
const $contract = $preserve($z.preprocess($ownFields, $z.looseObject({
	["event"]: $z.literal("result"),
	["t"]: $z.number().min(0).refine(globalThis.Number.isInteger),
	["seq"]: $z.number().min(1).refine(globalThis.Number.isInteger),
	["run"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["range"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["before_merge"]: $z.preprocess($ownFields, $z.looseObject({
		["items"]: $z.array($z.preprocess($ownFields, $z.looseObject({
			["kind"]: $z.union([
				$z.literal("migration"),
				$z.literal("generated"),
				$z.literal("regenerate"),
				$z.literal("contract")
			]),
			["paths"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)).min(1),
			["says"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
		}))),
		["guards"]: $z.array($z.preprocess($ownFields, $z.looseObject({
			["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["kind"]: $z.union([
				$z.literal("migration"),
				$z.literal("flag"),
				$z.literal("version")
			])
		}))),
		["unguarded"]: $z.boolean(),
		["unguarded_because"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
	})),
	["after_merge"]: $z.preprocess($ownFields, $z.looseObject({
		["read"]: $z.array($z.preprocess($ownFields, $z.looseObject({
			["file"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["present"]: $z.boolean(),
			["headings"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1))
		}))),
		["steps"]: $z.array($z.preprocess($ownFields, $z.looseObject({
			["step"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["file"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["heading"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
		}))),
		["declared"]: $z.boolean(),
		["nothing_to_do"]: $z.boolean(),
		["statement"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
	})),
	["digest"]: $z.string().regex(globalThis.RegExp("^[0-9a-f]{64}$", "u")),
	["_schema"]: $z.preprocess($ownFields, $z.strictObject({
		["id"]: $z.literal("footprint.landing"),
		["version"]: $z.literal("1.1.0")
	}))
})), (value: unknown): boolean => true);
export { $contract as Wire };

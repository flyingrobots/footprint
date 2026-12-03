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
const $reference0 = $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1);
const $reference1 = $z.string().regex(globalThis.RegExp("^(?:[a-f0-9]{40}|[a-f0-9]{64})$", "u"));
const $reference2 = $z.preprocess($ownFields, $z.strictObject({
	["start"]: $z.number().min(0).refine(globalThis.Number.isInteger),
	["count"]: $z.number().min(0).refine(globalThis.Number.isInteger)
}));
const $check3 = $z.preprocess($ownFields, $z.looseObject({}));
const $check4 = $z.array($z.unknown());
const $check5 = $z.array($z.unknown()).min(1);
const $check6 = $z.string();
const $check7 = $preserve($z.string(), (value: unknown): boolean => !$check6.safeParse(value).success).nullable();
const $check8 = $z.preprocess($ownFields, $z.looseObject({ ["path_evidence"]: $preserve($z.unknown(), (value: unknown): boolean => ($check4.safeParse(value).success ? $check5.safeParse(value).success : true) && !$check7.safeParse(value).success).nullable().optional() }));
const $check9 = $preserve($z.unknown(), (value: unknown): boolean => $check3.safeParse(value).success ? $check8.safeParse(value).success : true);
const $check10 = $z.preprocess($ownFields, $z.looseObject({}));
const $check11 = $z.array($z.unknown());
const $check12 = $z.array($z.unknown()).min(1);
const $check13 = $z.string();
const $check14 = $preserve($z.string(), (value: unknown): boolean => !$check13.safeParse(value).success).nullable();
const $check15 = $z.preprocess($ownFields, $z.looseObject({ ["lexical_types"]: $preserve($z.unknown(), (value: unknown): boolean => ($check11.safeParse(value).success ? $check12.safeParse(value).success : true) && !$check14.safeParse(value).success).nullable().optional() }));
const $check16 = $preserve($z.unknown(), (value: unknown): boolean => $check10.safeParse(value).success ? $check15.safeParse(value).success : true);
const $reference17 = $z.string().regex(globalThis.RegExp("^(?:[a-f0-9]{40}|[a-f0-9]{64})$", "u")).nullable();
const $contract = $preserve($z.preprocess($ownFields, $z.strictObject({
	["event"]: $z.literal("result"),
	["t"]: $z.number().min(0).refine(globalThis.Number.isInteger),
	["seq"]: $z.number().min(1).refine(globalThis.Number.isInteger),
	["run"]: $reference0,
	["range"]: $reference0,
	["base_commit"]: $reference1.nullable(),
	["head_commit"]: $reference1.nullable(),
	["hunks"]: $z.array($preserve($z.preprocess($ownFields, $z.strictObject({
		["path"]: $reference0,
		["previous_path"]: $reference0.optional(),
		["base"]: $reference2,
		["head"]: $reference2,
		["path_evidence"]: $z.array($reference0),
		["lexical_types"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["name"]: $reference0,
			["kind"]: $reference0,
			["side"]: $z.union([$z.literal("base"), $z.literal("head")]),
			["decoder_mentions"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["file"]: $reference0,
				["line"]: $z.number().min(1).refine(globalThis.Number.isInteger)
			}))).min(1)
		})))
	})), (value: unknown): boolean => $check9.safeParse(value).success || $check16.safeParse(value).success)),
	["limitations"]: $z.array($z.preprocess($ownFields, $z.strictObject({
		["code"]: $reference0,
		["reason"]: $reference0
	}))),
	["markdown"]: $z.string().optional(),
	["digest"]: $z.string().regex(globalThis.RegExp("^[a-f0-9]{64}$", "u")),
	["_schema"]: $z.preprocess($ownFields, $z.strictObject({
		["id"]: $z.literal("footprint.persisted_formats"),
		["version"]: $z.literal("1.0.0")
	}))
})), (value: unknown): boolean => true);
export { $contract as Wire };

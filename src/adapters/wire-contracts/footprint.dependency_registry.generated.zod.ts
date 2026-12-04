import { z as $z } from "zod";
import { checkFormat as $checkFormat } from "./formats";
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
const $check0 = $z.string();
const $check1 = $z.string().refine((value) => $checkFormat("uri", value), "uri");
const $reference2 = $z.preprocess($ownFields, $z.strictObject({
	["label"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["value"]: $z.union([$z.string(), $z.number().refine(globalThis.Number.isInteger)]),
	["url"]: $preserve($z.string(), (value: unknown): boolean => $check0.safeParse(value).success ? $check1.safeParse(value).success : true),
	["field"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
}));
const $check3 = $z.string();
const $check4 = $z.string().refine((value) => $checkFormat("uri", value), "uri");
const $reference5 = $z.preprocess($ownFields, $z.strictObject({
	["field"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["url"]: $preserve($z.string(), (value: unknown): boolean => $check3.safeParse(value).success ? $check4.safeParse(value).success : true).optional()
}));
const $reference6 = $z.preprocess($ownFields, $z.strictObject({
	["name"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["registry"]: $z.union([
		$z.literal("npm"),
		$z.literal("crates.io"),
		$z.literal("PyPI")
	]),
	["manifest"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["requested"]: $z.string(),
	["lockfile"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
	["locked_version"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
	["previous_version"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
	["facts"]: $z.array($reference2),
	["limitations"]: $z.array($reference5)
}));
const $contract = $preserve($z.preprocess($ownFields, $z.strictObject({
	["event"]: $z.literal("result"),
	["t"]: $z.number().min(0).refine(globalThis.Number.isInteger),
	["seq"]: $z.number().min(1).refine(globalThis.Number.isInteger),
	["run"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["range"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["packages"]: $z.array($reference6),
	["unavailable_manifests"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)),
	["markdown"]: $z.string().optional(),
	["digest"]: $z.string().regex(globalThis.RegExp("^[0-9a-f]{64}$", "u")),
	["_schema"]: $z.preprocess($ownFields, $z.strictObject({
		["id"]: $z.literal("footprint.dependency_registry"),
		["version"]: $z.literal("1.0.0")
	}))
})), (value: unknown): boolean => true);
export { $contract as Wire };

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
	["target_commit"]: $z.string().regex(globalThis.RegExp("^(?:[a-f0-9]{40}|[a-f0-9]{64})$", "u")).nullable(),
	["subject_commit"]: $z.string().regex(globalThis.RegExp("^(?:[a-f0-9]{40}|[a-f0-9]{64})$", "u")).nullable(),
	["checkpoints"]: $z.array($z.xor([
		$z.preprocess($ownFields, $z.strictObject({
			["wave"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["pull_requests"]: $z.array($z.number().min(1).refine(globalThis.Number.isInteger)),
			["result"]: $z.literal("clean")
		})),
		$z.preprocess($ownFields, $z.strictObject({
			["wave"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["pull_requests"]: $z.array($z.number().min(1).refine(globalThis.Number.isInteger)),
			["result"]: $z.literal("conflicted"),
			["paths"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1))
		})),
		$z.preprocess($ownFields, $z.strictObject({
			["wave"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["pull_requests"]: $z.array($z.number().min(1).refine(globalThis.Number.isInteger)),
			["result"]: $z.literal("unavailable"),
			["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
		}))
	])).min(1),
	["excluded_pull_requests"]: $z.array($z.preprocess($ownFields, $z.strictObject({
		["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
		["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
	}))),
	["waves_limitation"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).nullable(),
	["markdown"]: $z.string().optional(),
	["digest"]: $z.string().regex(globalThis.RegExp("^[a-f0-9]{64}$", "u")),
	["_schema"]: $z.preprocess($ownFields, $z.strictObject({
		["id"]: $z.literal("footprint.revert_scenarios"),
		["version"]: $z.literal("1.0.0")
	}))
})), (value: unknown): boolean => true);
export { $contract as Wire };

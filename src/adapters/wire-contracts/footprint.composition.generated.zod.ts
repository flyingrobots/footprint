import { z as $z } from "zod";
import type * as $types from "./footprint.composition.generated.types";
const $ownFields = (value: unknown): unknown => typeof value === "object" && value !== null && !globalThis.Array.isArray(value) ? new globalThis.Proxy(globalThis.Object.create(null), {
	get: (_target, key) => globalThis.Object.hasOwn(value, key) ? globalThis.Reflect.get(value, key) : undefined,
	has: (_target, key) => globalThis.Object.hasOwn(value, key),
	ownKeys: () => globalThis.Object.getOwnPropertyNames(value),
	getOwnPropertyDescriptor: (_target, key) => globalThis.Object.hasOwn(value, key) ? {
		configurable: true,
		enumerable: true
	} : undefined
}) : value;
const $jsonKey = (value: unknown): unknown => globalThis.Array.isArray(value) ? value.map($jsonKey) : typeof value === "object" && value !== null ? { entries: globalThis.Object.keys(value).sort().map((key) => [key, $jsonKey(globalThis.Reflect.get(value, key))]) } : value;
const $preserve = <T extends $z.ZodType>(schema: T, check: (value: unknown) => boolean) => $z.custom<$z.output<T>>((value: unknown): boolean => schema.safeParse(value).success && check(value));
const $recursive0 = $z.lazy((): $z.ZodType<$types.Shape_configPresentValue> => $recursiveBody0);
const $reference0 = $z.string().regex(globalThis.RegExp("^(?:[0-9a-f]{40}|[0-9a-f]{64})$", "u"));
const $check1 = $z.preprocess($ownFields, $z.looseObject({}));
const $check2 = $z.number();
const $check3 = $z.number().min(1);
const $check4 = $z.string();
const $check5 = $preserve($z.string(), (value: unknown): boolean => !$check4.safeParse(value).success).nullable();
const $check6 = $z.preprocess($ownFields, $z.looseObject({ ["count"]: $preserve($z.unknown(), (value: unknown): boolean => ($check2.safeParse(value).success ? $check3.safeParse(value).success : true) && !$check5.safeParse(value).success).nullable().optional() }));
const $check7 = $preserve($z.unknown(), (value: unknown): boolean => $check1.safeParse(value).success ? $check6.safeParse(value).success : true);
const $check8 = $z.preprocess($ownFields, $z.looseObject({}));
const $check9 = $z.number();
const $check10 = $z.number().min(1);
const $check11 = $z.string();
const $check12 = $preserve($z.string(), (value: unknown): boolean => !$check11.safeParse(value).success).nullable();
const $check13 = $z.preprocess($ownFields, $z.looseObject({ ["start"]: $preserve($z.unknown(), (value: unknown): boolean => ($check9.safeParse(value).success ? $check10.safeParse(value).success : true) && !$check12.safeParse(value).success).nullable().optional() }));
const $check14 = $preserve($z.unknown(), (value: unknown): boolean => $check8.safeParse(value).success ? $check13.safeParse(value).success : true);
const $reference15 = $preserve($z.preprocess($ownFields, $z.strictObject({
	["start"]: $z.number().min(0).refine(globalThis.Number.isInteger),
	["count"]: $z.number().min(0).refine(globalThis.Number.isInteger)
})), (value: unknown): boolean => $check7.safeParse(value).success ? $check14.safeParse(value).success : true);
const $reference16 = $z.preprocess($ownFields, $z.strictObject({ ["kind"]: $z.literal("outside") }));
const $reference17 = $z.preprocess($ownFields, $z.strictObject({
	["kind"]: $z.literal("unplaced"),
	["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
}));
const $reference18 = $z.xor([
	$z.preprocess($ownFields, $z.strictObject({
		["kind"]: $z.literal("symbol"),
		["name"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["symbol_kind"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
	})),
	$reference16,
	$reference17
]);
const $check19 = $z.preprocess($ownFields, $z.looseObject({}));
const $check20 = $z.preprocess($ownFields, $z.looseObject({}));
const $check21 = $z.preprocess($ownFields, $z.looseObject({ ["count"]: $z.literal(0).optional() }));
const $check22 = $z.string();
const $check23 = $preserve($z.string(), (value: unknown): boolean => !$check22.safeParse(value).success).nullable();
const $check24 = $z.preprocess($ownFields, $z.looseObject({}));
const $check25 = $z.number();
const $check26 = $z.number().min(1);
const $check27 = $z.string();
const $check28 = $preserve($z.string(), (value: unknown): boolean => !$check27.safeParse(value).success).nullable();
const $check29 = $z.preprocess($ownFields, $z.looseObject({ ["count"]: $preserve($z.unknown(), (value: unknown): boolean => ($check25.safeParse(value).success ? $check26.safeParse(value).success : true) && !$check28.safeParse(value).success).nullable().optional() }));
const $check30 = $z.string();
const $check31 = $preserve($z.string(), (value: unknown): boolean => !$check30.safeParse(value).success).nullable();
const $check32 = $z.preprocess($ownFields, $z.looseObject({
	["base"]: $preserve($z.unknown(), (value: unknown): boolean => ($check20.safeParse(value).success ? $check21.safeParse(value).success : true) && !$check23.safeParse(value).success).nullable().optional(),
	["head"]: $preserve($z.unknown(), (value: unknown): boolean => ($check24.safeParse(value).success ? $check29.safeParse(value).success : true) && !$check31.safeParse(value).success).nullable().optional()
}));
const $check33 = $preserve($z.unknown(), (value: unknown): boolean => $check19.safeParse(value).success ? $check32.safeParse(value).success : true);
const $check34 = $z.preprocess($ownFields, $z.looseObject({}));
const $check35 = $z.preprocess($ownFields, $z.looseObject({ ["side"]: $z.literal("base").optional() }));
const $check36 = $preserve($z.unknown(), (value: unknown): boolean => $check34.safeParse(value).success ? $check35.safeParse(value).success : true);
const $check37 = $z.preprocess($ownFields, $z.looseObject({}));
const $check38 = $z.preprocess($ownFields, $z.looseObject({}));
const $check39 = $z.number();
const $check40 = $z.number().min(1);
const $check41 = $z.string();
const $check42 = $preserve($z.string(), (value: unknown): boolean => !$check41.safeParse(value).success).nullable();
const $check43 = $z.preprocess($ownFields, $z.looseObject({ ["count"]: $preserve($z.unknown(), (value: unknown): boolean => ($check39.safeParse(value).success ? $check40.safeParse(value).success : true) && !$check42.safeParse(value).success).nullable().optional() }));
const $check44 = $z.string();
const $check45 = $preserve($z.string(), (value: unknown): boolean => !$check44.safeParse(value).success).nullable();
const $check46 = $z.preprocess($ownFields, $z.looseObject({ ["base"]: $preserve($z.unknown(), (value: unknown): boolean => ($check38.safeParse(value).success ? $check43.safeParse(value).success : true) && !$check45.safeParse(value).success).nullable().optional() }));
const $check47 = $preserve($z.unknown(), (value: unknown): boolean => $check37.safeParse(value).success ? $check46.safeParse(value).success : true);
const $reference48 = $preserve($z.preprocess($ownFields, $z.strictObject({
	["base"]: $reference15,
	["head"]: $reference15,
	["side"]: $z.union([$z.literal("base"), $z.literal("head")]),
	["placement"]: $reference18
})), (value: unknown): boolean => $check36.safeParse(value).success ? $check47.safeParse(value).success : $check33.safeParse(value).success);
const $reference49 = $z.preprocess($ownFields, $z.strictObject({
	["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
}));
const $check50 = $z.preprocess($ownFields, $z.looseObject({}));
const $check51 = $z.preprocess($ownFields, $z.looseObject({ ["reason"]: $z.unknown() }));
const $check52 = $preserve($z.unknown(), (value: unknown): boolean => $check50.safeParse(value).success ? $check51.safeParse(value).success : true);
const $check53 = $preserve($z.unknown(), (value: unknown): boolean => !$check52.safeParse(value).success);
const $check54 = $z.preprocess($ownFields, $z.looseObject({}));
const $check55 = $z.string();
const $check56 = $z.preprocess($ownFields, $z.looseObject({ ["hunks"]: $preserve($z.string(), (value: unknown): boolean => !$check55.safeParse(value).success).nullable().optional() }));
const $check57 = $preserve($z.unknown(), (value: unknown): boolean => $check54.safeParse(value).success ? $check56.safeParse(value).success : true);
const $check58 = $z.preprocess($ownFields, $z.looseObject({}));
const $check59 = $z.preprocess($ownFields, $z.looseObject({ ["reason"]: $z.unknown() }));
const $check60 = $preserve($z.unknown(), (value: unknown): boolean => $check58.safeParse(value).success ? $check59.safeParse(value).success : true);
const $reference61 = $preserve($z.preprocess($ownFields, $z.strictObject({
	["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["previous_path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
	["hunks"]: $z.array($reference48).nullable(),
	["reason"]: $reference49.optional()
})), (value: unknown): boolean => $check57.safeParse(value).success ? $check60.safeParse(value).success : $check53.safeParse(value).success);
const $reference62 = $z.xor([
	$z.preprocess($ownFields, $z.strictObject({
		["kind"]: $z.literal("heading"),
		["path"]: $z.array($z.string()).min(1),
		["line"]: $z.number().min(1).refine(globalThis.Number.isInteger),
		["new"]: $z.boolean()
	})),
	$reference16,
	$reference17
]);
const $reference63 = $z.preprocess($ownFields, $z.strictObject({
	["base"]: $reference15,
	["head"]: $reference15,
	["locations"]: $z.array($reference62).min(1)
}));
const $check64 = $z.preprocess($ownFields, $z.looseObject({}));
const $check65 = $z.preprocess($ownFields, $z.looseObject({ ["reason"]: $z.unknown() }));
const $check66 = $preserve($z.unknown(), (value: unknown): boolean => $check64.safeParse(value).success ? $check65.safeParse(value).success : true);
const $check67 = $preserve($z.unknown(), (value: unknown): boolean => !$check66.safeParse(value).success);
const $check68 = $z.preprocess($ownFields, $z.looseObject({}));
const $check69 = $z.string();
const $check70 = $z.preprocess($ownFields, $z.looseObject({ ["hunks"]: $preserve($z.string(), (value: unknown): boolean => !$check69.safeParse(value).success).nullable().optional() }));
const $check71 = $preserve($z.unknown(), (value: unknown): boolean => $check68.safeParse(value).success ? $check70.safeParse(value).success : true);
const $check72 = $z.preprocess($ownFields, $z.looseObject({}));
const $check73 = $z.preprocess($ownFields, $z.looseObject({ ["reason"]: $z.unknown() }));
const $check74 = $preserve($z.unknown(), (value: unknown): boolean => $check72.safeParse(value).success ? $check73.safeParse(value).success : true);
const $reference75 = $preserve($z.preprocess($ownFields, $z.strictObject({
	["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["previous_path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
	["hunks"]: $z.array($reference63).nullable(),
	["reason"]: $reference49.optional()
})), (value: unknown): boolean => $check71.safeParse(value).success ? $check74.safeParse(value).success : $check67.safeParse(value).success);
const $reference76 = $z.preprocess($ownFields, $z.strictObject({
	["side"]: $z.union([$z.literal("base"), $z.literal("head")]),
	["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
}));
const $check77 = $z.preprocess($ownFields, $z.looseObject({}));
const $reference78 = $z.preprocess($ownFields, $z.strictObject({
	["kind"]: $z.literal("number"),
	["decimal"]: $z.string().regex(globalThis.RegExp("^-?(?:0|[1-9][0-9]*)(?:[.][0-9]+)?(?:e-?[0-9]+)?$", "u"))
}));
const $reference79 = $z.preprocess($ownFields, $z.strictObject({
	["kind"]: $z.literal("yaml_key"),
	["value"]: $z.union([$z.union([$z.number(), $z.boolean()]), $reference78]).nullable(),
	["yaml_type"]: $z.literal("float").optional()
}));
const $reference80 = $z.xor([$z.preprocess($ownFields, $z.strictObject({ ["kind"]: $z.literal("absent") })), $recursive0]);
const $reference81 = $z.preprocess($ownFields, $z.strictObject({
	["path"]: $z.array($z.xor([
		$z.string(),
		$z.number().min(0).refine(globalThis.Number.isInteger),
		$reference79
	])),
	["before"]: $reference80,
	["after"]: $reference80,
	["dependency_bump"]: $z.boolean()
}));
const $reference82 = $z.preprocess($ownFields, $z.strictObject({
	["base"]: $reference15,
	["head"]: $reference15,
	["edits"]: $z.array($reference81)
}));
const $check83 = $z.preprocess($ownFields, $z.looseObject({
	["status"]: $z.literal("parsed").optional(),
	["hunks"]: $z.array($reference82).optional()
}));
const $check84 = $z.preprocess($ownFields, $z.looseObject({}));
const $check85 = $z.preprocess($ownFields, $z.looseObject({ ["reason"]: $z.unknown() }));
const $check86 = $z.string();
const $check87 = $preserve($z.string(), (value: unknown): boolean => !$check86.safeParse(value).success).nullable();
const $check88 = $z.preprocess($ownFields, $z.looseObject({}));
const $check89 = $z.preprocess($ownFields, $z.looseObject({ ["issues"]: $z.unknown() }));
const $check90 = $z.string();
const $check91 = $preserve($z.string(), (value: unknown): boolean => !$check90.safeParse(value).success).nullable();
const $check92 = $z.union([$preserve($z.unknown(), (value: unknown): boolean => ($check84.safeParse(value).success ? $check85.safeParse(value).success : true) && !$check87.safeParse(value).success), $preserve($z.unknown(), (value: unknown): boolean => ($check88.safeParse(value).success ? $check89.safeParse(value).success : true) && !$check91.safeParse(value).success)]).nullable();
const $check93 = $preserve($z.unknown(), (value: unknown): boolean => ($check77.safeParse(value).success ? $check83.safeParse(value).success : true) && !$check92.safeParse(value).success);
const $check94 = $z.preprocess($ownFields, $z.looseObject({}));
const $reference95 = $z.preprocess($ownFields, $z.strictObject({
	["base"]: $reference15,
	["head"]: $reference15
}));
const $check96 = $z.preprocess($ownFields, $z.looseObject({
	["status"]: $z.literal("unparsed").optional(),
	["hunks"]: $z.array($reference95).optional(),
	["issues"]: $z.unknown()
}));
const $check97 = $z.preprocess($ownFields, $z.looseObject({}));
const $check98 = $z.preprocess($ownFields, $z.looseObject({ ["reason"]: $z.unknown() }));
const $check99 = $preserve($z.unknown(), (value: unknown): boolean => $check97.safeParse(value).success ? $check98.safeParse(value).success : true);
const $check100 = $preserve($z.unknown(), (value: unknown): boolean => ($check94.safeParse(value).success ? $check96.safeParse(value).success : true) && !$check99.safeParse(value).success);
const $check101 = $z.preprocess($ownFields, $z.looseObject({}));
const $check102 = $z.string();
const $check103 = $z.preprocess($ownFields, $z.looseObject({
	["status"]: $z.literal("unavailable").optional(),
	["hunks"]: $preserve($z.string(), (value: unknown): boolean => !$check102.safeParse(value).success).nullable().optional(),
	["reason"]: $z.unknown()
}));
const $check104 = $z.preprocess($ownFields, $z.looseObject({}));
const $check105 = $z.preprocess($ownFields, $z.looseObject({ ["issues"]: $z.unknown() }));
const $check106 = $preserve($z.unknown(), (value: unknown): boolean => $check104.safeParse(value).success ? $check105.safeParse(value).success : true);
const $check107 = $preserve($z.unknown(), (value: unknown): boolean => ($check101.safeParse(value).success ? $check103.safeParse(value).success : true) && !$check106.safeParse(value).success);
const $reference108 = $preserve($z.preprocess($ownFields, $z.strictObject({
	["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["previous_path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
	["format"]: $z.union([$z.literal("json"), $z.literal("yaml")]),
	["status"]: $z.union([
		$z.literal("parsed"),
		$z.literal("unparsed"),
		$z.literal("unavailable")
	]),
	["hunks"]: $z.array($z.unknown()).nullable(),
	["reason"]: $reference49.optional(),
	["issues"]: $z.array($reference76).min(1).max(2).optional()
})), (value: unknown): boolean => [
	$check93.safeParse(value).success,
	$check100.safeParse(value).success,
	$check107.safeParse(value).success
].filter(globalThis.Boolean).length === 1);
const $reference109 = $z.preprocess($ownFields, $z.strictObject({
	["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["name"]: $z.string(),
	["line"]: $z.number().min(1).refine(globalThis.Number.isInteger)
}));
const $reference110 = $z.string().regex(globalThis.RegExp("^(?:[0-9a-f]{40}|[0-9a-f]{64})$", "u")).nullable();
const $reference111 = $z.preprocess($ownFields, $z.strictObject({
	["kind"]: $z.literal("yaml_float"),
	["value"]: $z.union([$z.number(), $reference78])
}));
const $recursiveBody0 = $z.xor([
	$z.preprocess($ownFields, $z.strictObject({
		["kind"]: $z.literal("value"),
		["value"]: $z.unknown()
	})),
	$reference78,
	$z.preprocess($ownFields, $z.strictObject({
		["kind"]: $z.literal("mapping"),
		["entries"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["key"]: $z.union([
				$z.union([
					$z.string(),
					$z.number(),
					$z.boolean()
				]),
				$reference78,
				$reference111
			]).nullable(),
			["value"]: $recursive0
		})))
	})),
	$z.preprocess($ownFields, $z.strictObject({
		["kind"]: $z.literal("sequence"),
		["items"]: $z.array($recursive0)
	}))
]);
const $contract = $preserve($z.preprocess($ownFields, $z.looseObject({
	["event"]: $z.literal("result"),
	["t"]: $z.number().min(0).refine(globalThis.Number.isInteger),
	["seq"]: $z.number().min(1).refine(globalThis.Number.isInteger),
	["run"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["range"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["composition"]: $z.preprocess($ownFields, $z.looseObject({
		["files"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["added"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["removed"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["binaryFiles"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["byCategory"]: $z.array($z.preprocess($ownFields, $z.looseObject({
			["category"]: $z.union([
				$z.literal("source"),
				$z.literal("test"),
				$z.literal("docs"),
				$z.literal("config"),
				$z.literal("ci"),
				$z.literal("generated"),
				$z.literal("assets")
			]),
			["files"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["added"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["removed"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["share"]: $z.number().min(0).max(100)
		})))
	})),
	["gut_check"]: $z.preprocess($ownFields, $z.looseObject({
		["headline"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["flags"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1))
	})),
	["structural"]: $z.preprocess($ownFields, $z.looseObject({
		["available"]: $z.boolean(),
		["structural"]: $z.number().min(0).refine(globalThis.Number.isInteger).optional(),
		["formatting"]: $z.number().min(0).refine(globalThis.Number.isInteger).optional(),
		["symbolsAdded"]: $z.number().min(0).refine(globalThis.Number.isInteger).optional(),
		["symbolsRemoved"]: $z.number().min(0).refine(globalThis.Number.isInteger).optional(),
		["symbolsChanged"]: $z.number().min(0).refine(globalThis.Number.isInteger).optional(),
		["breakingChanges"]: $z.array($z.string()).optional()
	})),
	["hunk_placements"]: $z.preprocess($ownFields, $z.strictObject({
		["base_commit"]: $reference0.nullable(),
		["head_commit"]: $reference0.nullable(),
		["outline_budget"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["outlines_run"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["files"]: $z.array($reference61)
	})),
	["markdown_placements"]: $z.preprocess($ownFields, $z.strictObject({
		["base_commit"]: $reference0.nullable(),
		["head_commit"]: $reference0.nullable(),
		["files"]: $z.array($reference75)
	})),
	["config_placements"]: $z.preprocess($ownFields, $z.strictObject({
		["base_commit"]: $reference0.nullable(),
		["head_commit"]: $reference0.nullable(),
		["files"]: $z.array($reference108)
	})),
	["test_declarations"]: $z.preprocess($ownFields, $z.strictObject({
		["added"]: $z.array($reference109),
		["removed"]: $z.array($reference109),
		["unavailable"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["side"]: $z.union([
				$z.literal("base"),
				$z.literal("head"),
				$z.literal("both")
			]),
			["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
		})))
	})),
	["moved_blocks"]: $z.preprocess($ownFields, $z.strictObject({
		["status"]: $z.union([
			$z.literal("available"),
			$z.literal("partial"),
			$z.literal("unavailable")
		]),
		["added"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["removed"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["files"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["added"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["removed"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["sources"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1))
		}))),
		["unmeasured"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)),
		["reason"]: $z.preprocess($ownFields, $z.strictObject({
			["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
		})).optional()
	})),
	["whitespace"]: $z.preprocess($ownFields, $z.strictObject({
		["status"]: $z.union([
			$z.literal("available"),
			$z.literal("partial"),
			$z.literal("unavailable")
		]),
		["added"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["removed"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
		["files"]: $z.array($z.xor([
			$z.preprocess($ownFields, $z.strictObject({
				["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["status"]: $z.literal("measured"),
				["added"]: $z.number().min(0).refine(globalThis.Number.isInteger),
				["removed"]: $z.number().min(0).refine(globalThis.Number.isInteger)
			})),
			$z.preprocess($ownFields, $z.strictObject({
				["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["status"]: $z.literal("not_applicable")
			})),
			$z.preprocess($ownFields, $z.strictObject({
				["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["status"]: $z.literal("unavailable"),
				["reason"]: $z.union([
					$z.literal("increased_count"),
					$z.literal("identity_changed"),
					$z.literal("numstat_failed")
				])
			}))
		]))
	})),
	["target_containment"]: $z.preprocess($ownFields, $z.strictObject({
		["target_ref"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["target_commit"]: $reference0.nullable(),
		["status"]: $z.union([
			$z.literal("contained"),
			$z.literal("not_contained"),
			$z.literal("unavailable"),
			$z.literal("no_changes")
		]),
		["contained_files"]: $preserve($z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)), (value: unknown): boolean => globalThis.Array.isArray(value) && new globalThis.Set(value.map((item) => globalThis.JSON.stringify($jsonKey(item)))).size === value.length),
		["unavailable_files"]: $preserve($z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)), (value: unknown): boolean => globalThis.Array.isArray(value) && new globalThis.Set(value.map((item) => globalThis.JSON.stringify($jsonKey(item)))).size === value.length),
		["merged_pull_requests"]: $preserve($z.array($z.number().min(1).refine(globalThis.Number.isInteger)), (value: unknown): boolean => globalThis.Array.isArray(value) && new globalThis.Set(value.map((item) => globalThis.JSON.stringify($jsonKey(item)))).size === value.length)
	})),
	["digest"]: $z.string().regex(globalThis.RegExp("^[0-9a-f]{64}$", "u")),
	["_schema"]: $z.preprocess($ownFields, $z.strictObject({
		["id"]: $z.literal("footprint.composition"),
		["version"]: $z.literal("1.7.0")
	}))
})), (value: unknown): boolean => true);
export { $contract as Wire };
type $Check<T extends true> = T;
type $Equal<
	A,
	B
> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
export type $WesleyZodChecks = [$Check<$Equal<$z.infer<typeof $recursiveBody0>, $types.Shape_configPresentValue>>];

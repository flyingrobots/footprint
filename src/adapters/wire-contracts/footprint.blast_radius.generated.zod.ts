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
const $jsonKey = (value: unknown): unknown => globalThis.Array.isArray(value) ? value.map($jsonKey) : typeof value === "object" && value !== null ? { entries: globalThis.Object.keys(value).sort().map((key) => [key, $jsonKey(globalThis.Reflect.get(value, key))]) } : value;
const $preserve = <T extends $z.ZodType>(schema: T, check: (value: unknown) => boolean) => $z.custom<$z.output<T>>((value: unknown): boolean => schema.safeParse(value).success && check(value));
const $reference0 = $z.string().regex(globalThis.RegExp("^(?:[a-f0-9]{40}|[a-f0-9]{64})$", "u"));
const $reference1 = $z.preprocess($ownFields, $z.strictObject({
	["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
}));
const $reference2 = $z.array($z.preprocess($ownFields, $z.strictObject({
	["symbol"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["file"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["kind"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
	["signature"]: $z.string().optional(),
	["previous_signature"]: $z.string().optional(),
	["call_site_counts"]: $z.preprocess($ownFields, $z.strictObject({
		["test"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["non_test"]: $z.number().min(0).refine(globalThis.Number.isInteger)
	})).optional(),
	["call_sites"]: $z.array($z.preprocess($ownFields, $z.strictObject({
		["file"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["line"]: $z.number().min(1).refine(globalThis.Number.isInteger),
		["system"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["mitigation"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["mitigation_basis"]: $z.union([
			$z.literal("declaring_file"),
			$z.literal("test_file"),
			$z.literal("other_system"),
			$z.literal("unassigned")
		])
	}))).optional()
})));
const $check3 = $z.preprocess($ownFields, $z.looseObject({}));
const $check4 = $z.preprocess($ownFields, $z.looseObject({ ["available"]: $z.literal(false) }));
const $check5 = $preserve($z.unknown(), (value: unknown): boolean => $check3.safeParse(value).success ? $check4.safeParse(value).success : true);
const $check6 = $z.preprocess($ownFields, $z.looseObject({}));
const $check7 = $z.preprocess($ownFields, $z.looseObject({
	["available"]: $z.unknown(),
	["method"]: $z.unknown(),
	["reason"]: $z.unknown()
}));
const $check8 = $preserve($z.unknown(), (value: unknown): boolean => $check6.safeParse(value).success ? $check7.safeParse(value).success : true);
const $check9 = $preserve($z.unknown(), (value: unknown): boolean => $check5.safeParse(value).success ? $check8.safeParse(value).success : true);
const $check10 = $z.preprocess($ownFields, $z.looseObject({}));
const $check11 = $z.preprocess($ownFields, $z.looseObject({ ["available"]: $z.literal(true) }));
const $check12 = $preserve($z.unknown(), (value: unknown): boolean => $check10.safeParse(value).success ? $check11.safeParse(value).success : true);
const $check13 = $z.preprocess($ownFields, $z.looseObject({}));
const $check14 = $z.preprocess($ownFields, $z.looseObject({
	["available"]: $z.unknown(),
	["method"]: $z.unknown(),
	["files_scanned"]: $z.unknown(),
	["files_skipped"]: $z.unknown()
}));
const $check15 = $preserve($z.unknown(), (value: unknown): boolean => $check13.safeParse(value).success ? $check14.safeParse(value).success : true);
const $check16 = $preserve($z.unknown(), (value: unknown): boolean => $check12.safeParse(value).success ? $check15.safeParse(value).success : true);
const $check17 = $z.preprocess($ownFields, $z.looseObject({}));
const $check18 = $z.preprocess($ownFields, $z.looseObject({ ["available"]: $z.literal(false) }));
const $check19 = $preserve($z.unknown(), (value: unknown): boolean => $check17.safeParse(value).success ? $check18.safeParse(value).success : true);
const $check20 = $z.preprocess($ownFields, $z.looseObject({}));
const $check21 = $z.preprocess($ownFields, $z.looseObject({
	["available"]: $z.unknown(),
	["reason"]: $z.unknown()
}));
const $check22 = $preserve($z.unknown(), (value: unknown): boolean => $check20.safeParse(value).success ? $check21.safeParse(value).success : true);
const $check23 = $preserve($z.unknown(), (value: unknown): boolean => $check19.safeParse(value).success ? $check22.safeParse(value).success : true);
const $check24 = $z.preprocess($ownFields, $z.looseObject({}));
const $check25 = $z.preprocess($ownFields, $z.looseObject({ ["available"]: $z.literal(true) }));
const $check26 = $preserve($z.unknown(), (value: unknown): boolean => $check24.safeParse(value).success ? $check25.safeParse(value).success : true);
const $check27 = $z.preprocess($ownFields, $z.looseObject({}));
const $check28 = $z.preprocess($ownFields, $z.looseObject({
	["available"]: $z.unknown(),
	["base"]: $z.unknown(),
	["head"]: $z.unknown(),
	["added"]: $z.unknown(),
	["removed"]: $z.unknown(),
	["signature_changed"]: $z.unknown(),
	["counts"]: $z.unknown(),
	["semver_impact"]: $z.unknown(),
	["call_site_scan"]: $z.unknown(),
	["contract"]: $z.unknown()
}));
const $check29 = $preserve($z.unknown(), (value: unknown): boolean => $check27.safeParse(value).success ? $check28.safeParse(value).success : true);
const $check30 = $preserve($z.unknown(), (value: unknown): boolean => $check26.safeParse(value).success ? $check29.safeParse(value).success : true);
const $check31 = $z.preprocess($ownFields, $z.looseObject({}));
const $check32 = $z.preprocess($ownFields, $z.looseObject({}));
const $check33 = $z.preprocess($ownFields, $z.looseObject({ ["available"]: $z.literal(true) }));
const $check34 = $z.string();
const $check35 = $preserve($z.string(), (value: unknown): boolean => !$check34.safeParse(value).success).nullable();
const $check36 = $z.preprocess($ownFields, $z.looseObject({ ["call_site_scan"]: $preserve($z.unknown(), (value: unknown): boolean => ($check32.safeParse(value).success ? $check33.safeParse(value).success : true) && !$check35.safeParse(value).success).nullable() }));
const $check37 = $preserve($z.unknown(), (value: unknown): boolean => $check31.safeParse(value).success ? $check36.safeParse(value).success : true);
const $check38 = $z.preprocess($ownFields, $z.looseObject({}));
const $check39 = $z.array($z.unknown());
const $check40 = $z.preprocess($ownFields, $z.looseObject({}));
const $check41 = $z.preprocess($ownFields, $z.looseObject({
	["symbol"]: $z.unknown(),
	["file"]: $z.unknown(),
	["call_sites"]: $z.unknown(),
	["call_site_counts"]: $z.unknown()
}));
const $check42 = $z.array($preserve($z.unknown(), (value: unknown): boolean => $check40.safeParse(value).success ? $check41.safeParse(value).success : true));
const $check43 = $z.string();
const $check44 = $preserve($z.string(), (value: unknown): boolean => !$check43.safeParse(value).success).nullable();
const $check45 = $z.array($z.unknown());
const $check46 = $z.preprocess($ownFields, $z.looseObject({}));
const $check47 = $z.preprocess($ownFields, $z.looseObject({
	["symbol"]: $z.unknown(),
	["file"]: $z.unknown(),
	["call_sites"]: $z.unknown(),
	["call_site_counts"]: $z.unknown()
}));
const $check48 = $z.array($preserve($z.unknown(), (value: unknown): boolean => $check46.safeParse(value).success ? $check47.safeParse(value).success : true));
const $check49 = $z.string();
const $check50 = $preserve($z.string(), (value: unknown): boolean => !$check49.safeParse(value).success).nullable();
const $check51 = $z.array($z.unknown());
const $check52 = $z.preprocess($ownFields, $z.looseObject({}));
const $check53 = $z.preprocess($ownFields, $z.looseObject({
	["symbol"]: $z.unknown(),
	["file"]: $z.unknown(),
	["call_sites"]: $z.unknown(),
	["call_site_counts"]: $z.unknown()
}));
const $check54 = $z.array($preserve($z.unknown(), (value: unknown): boolean => $check52.safeParse(value).success ? $check53.safeParse(value).success : true));
const $check55 = $z.string();
const $check56 = $preserve($z.string(), (value: unknown): boolean => !$check55.safeParse(value).success).nullable();
const $check57 = $z.preprocess($ownFields, $z.looseObject({}));
const $check58 = $z.preprocess($ownFields, $z.looseObject({
	["added"]: $z.unknown(),
	["removed"]: $z.unknown(),
	["signature_changed"]: $z.unknown(),
	["call_sites"]: $z.unknown()
}));
const $check59 = $z.string();
const $check60 = $preserve($z.string(), (value: unknown): boolean => !$check59.safeParse(value).success).nullable();
const $check61 = $z.preprocess($ownFields, $z.looseObject({
	["added"]: $preserve($z.unknown(), (value: unknown): boolean => ($check39.safeParse(value).success ? $check42.safeParse(value).success : true) && !$check44.safeParse(value).success).nullable().optional(),
	["removed"]: $preserve($z.unknown(), (value: unknown): boolean => ($check45.safeParse(value).success ? $check48.safeParse(value).success : true) && !$check50.safeParse(value).success).nullable().optional(),
	["signature_changed"]: $preserve($z.unknown(), (value: unknown): boolean => ($check51.safeParse(value).success ? $check54.safeParse(value).success : true) && !$check56.safeParse(value).success).nullable().optional(),
	["counts"]: $preserve($z.unknown(), (value: unknown): boolean => ($check57.safeParse(value).success ? $check58.safeParse(value).success : true) && !$check60.safeParse(value).success).nullable().optional(),
	["call_site_systems"]: $z.unknown()
}));
const $check62 = $preserve($z.unknown(), (value: unknown): boolean => $check38.safeParse(value).success ? $check61.safeParse(value).success : true);
const $check63 = $preserve($z.unknown(), (value: unknown): boolean => $check37.safeParse(value).success ? $check62.safeParse(value).success : true);
const $check64 = $z.preprocess($ownFields, $z.looseObject({}));
const $check65 = $z.preprocess($ownFields, $z.looseObject({}));
const $check66 = $z.preprocess($ownFields, $z.looseObject({ ["available"]: $z.literal(false) }));
const $check67 = $z.string();
const $check68 = $preserve($z.string(), (value: unknown): boolean => !$check67.safeParse(value).success).nullable();
const $check69 = $z.preprocess($ownFields, $z.looseObject({ ["call_site_scan"]: $preserve($z.unknown(), (value: unknown): boolean => ($check65.safeParse(value).success ? $check66.safeParse(value).success : true) && !$check68.safeParse(value).success).nullable() }));
const $check70 = $preserve($z.unknown(), (value: unknown): boolean => $check64.safeParse(value).success ? $check69.safeParse(value).success : true);
const $check71 = $z.preprocess($ownFields, $z.looseObject({}));
const $check72 = $z.preprocess($ownFields, $z.looseObject({ ["call_site_systems"]: $z.unknown() }));
const $check73 = $preserve($z.unknown(), (value: unknown): boolean => $check71.safeParse(value).success ? $check72.safeParse(value).success : true);
const $check74 = $preserve($z.unknown(), (value: unknown): boolean => !$check73.safeParse(value).success);
const $check75 = $preserve($z.unknown(), (value: unknown): boolean => $check70.safeParse(value).success ? $check74.safeParse(value).success : true);
const $contract = $preserve($z.preprocess($ownFields, $z.looseObject({
	["event"]: $z.literal("result"),
	["t"]: $z.number().min(0).refine(globalThis.Number.isInteger),
	["seq"]: $z.number().min(1).refine(globalThis.Number.isInteger),
	["run"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["range"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["target_identifier_matches"]: $z.preprocess($ownFields, $z.strictObject({
		["target_commit"]: $reference0,
		["repository"]: $z.string().nullable(),
		["status"]: $z.union([
			$z.literal("available"),
			$z.literal("partial"),
			$z.literal("unavailable")
		]),
		["skipped_candidate_files"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["reason"]: $reference1.optional(),
		["symbols"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["symbol"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["matches"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["file"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["line"]: $z.number().min(1).refine(globalThis.Number.isInteger)
			})))
		})))
	})).optional(),
	["contributions"]: $z.preprocess($ownFields, $z.strictObject({
		["base_commit"]: $reference0.nullable(),
		["unavailable"]: $reference1.optional(),
		["files"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["previous_path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
			["file_author"]: $z.string().nullable(),
			["lines"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["line"]: $z.number().min(1).refine(globalThis.Number.isInteger),
				["base_line"]: $z.number().min(1).refine(globalThis.Number.isInteger).nullable(),
				["contributor"]: $z.string().nullable()
			}))),
			["unavailable"]: $reference1.optional()
		})))
	})).optional(),
	["codeowners"]: $z.xor([
		$z.preprocess($ownFields, $z.strictObject({
			["status"]: $z.literal("available"),
			["base_commit"]: $reference0,
			["source"]: $z.union([
				$z.literal(".github/CODEOWNERS"),
				$z.literal("CODEOWNERS"),
				$z.literal("docs/CODEOWNERS")
			]),
			["files"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["owners"]: $preserve($z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)), (value: unknown): boolean => globalThis.Array.isArray(value) && new globalThis.Set(value.map((item) => globalThis.JSON.stringify($jsonKey(item)))).size === value.length)
			})))
		})),
		$z.preprocess($ownFields, $z.strictObject({
			["status"]: $z.literal("missing"),
			["base_commit"]: $reference0
		})),
		$z.preprocess($ownFields, $z.strictObject({
			["status"]: $z.literal("unavailable"),
			["base_commit"]: $reference0.nullable(),
			["reason"]: $z.preprocess($ownFields, $z.strictObject({
				["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
			}))
		}))
	]).optional(),
	["exports"]: $preserve($z.preprocess($ownFields, $z.looseObject({
		["available"]: $z.boolean(),
		["reason"]: $z.preprocess($ownFields, $z.looseObject({
			["code"]: $z.union([
				$z.literal("graft.not_resolved"),
				$z.literal("graft.exports_failed"),
				$z.literal("graft.output_unreadable"),
				$z.literal("graft.schema_mismatch"),
				$z.literal("range.unresolved")
			]),
			["detail"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
		})).optional(),
		["base"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
		["head"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
		["added"]: $reference2.optional(),
		["added_export_mentions"]: $z.preprocess($ownFields, $z.strictObject({
			["status"]: $z.union([
				$z.literal("available"),
				$z.literal("partial"),
				$z.literal("unavailable")
			]),
			["symbols"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["symbol"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["file"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["test_lines"]: $z.number().min(0).refine(globalThis.Number.isInteger),
				["non_test_lines"]: $z.number().min(0).refine(globalThis.Number.isInteger)
			})))
		})).optional(),
		["removed"]: $reference2.optional(),
		["signature_changed"]: $reference2.optional(),
		["counts"]: $z.preprocess($ownFields, $z.strictObject({
			["added"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["removed"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["signature_changed"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["call_sites"]: $z.number().min(0).refine(globalThis.Number.isInteger).optional()
		})).optional(),
		["semver_impact"]: $z.string().nullable().optional(),
		["call_site_scan"]: $preserve($z.preprocess($ownFields, $z.strictObject({
			["available"]: $z.boolean(),
			["method"]: $z.literal("identifier_scan"),
			["files_scanned"]: $z.number().min(0).refine(globalThis.Number.isInteger).optional(),
			["files_skipped"]: $z.preprocess($ownFields, $z.strictObject({
				["binary"]: $z.number().min(0).refine(globalThis.Number.isInteger),
				["unreadable"]: $z.number().min(0).refine(globalThis.Number.isInteger)
			})).optional(),
			["reason"]: $z.preprocess($ownFields, $z.strictObject({
				["code"]: $z.union([$z.literal("scan.not_run"), $z.literal("scan.ls_files_failed")]),
				["detail"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
			})).optional()
		})), (value: unknown): boolean => $check9.safeParse(value).success && $check16.safeParse(value).success).optional(),
		["call_site_systems"]: $z.preprocess($ownFields, $z.strictObject({
			["rule"]: $z.union([$z.literal("path_prefix"), $z.literal("workspace_package_or_path_prefix")]),
			["unavailable_workspace_manifests"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
			}))).min(1).optional(),
			["rule_detail"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["mitigation_rule"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["unassigned"]: $z.literal("(unassigned)"),
			["systems"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["system"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["call_sites"]: $z.number().min(1).refine(globalThis.Number.isInteger)
			})))
		})).optional(),
		["contract"]: $z.preprocess($ownFields, $z.strictObject({
			["id"]: $z.literal("graft.cli.struct_exports"),
			["version"]: $z.literal("1.0.0")
		})).optional()
	})), (value: unknown): boolean => $check23.safeParse(value).success && $check30.safeParse(value).success && $check63.safeParse(value).success && $check75.safeParse(value).success),
	["unanalysed_languages"]: $z.array($z.preprocess($ownFields, $z.strictObject({
		["extension"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["count"]: $z.number().min(1).refine(globalThis.Number.isInteger)
	}))),
	["digest"]: $z.string().regex(globalThis.RegExp("^[0-9a-f]{64}$", "u")),
	["_schema"]: $z.preprocess($ownFields, $z.strictObject({
		["id"]: $z.literal("footprint.blast_radius"),
		["version"]: $z.literal("1.7.0")
	}))
})), (value: unknown): boolean => true);
export { $contract as Wire };

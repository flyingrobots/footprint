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
const $jsonKey = (value: unknown): unknown => globalThis.Array.isArray(value) ? value.map($jsonKey) : typeof value === "object" && value !== null ? { entries: globalThis.Object.keys(value).sort().map((key) => [key, $jsonKey(globalThis.Reflect.get(value, key))]) } : value;
const $preserve = <T extends $z.ZodType>(schema: T, check: (value: unknown) => boolean) => $z.custom<$z.output<T>>((value: unknown): boolean => schema.safeParse(value).success && check(value));
const $check0 = $z.preprocess($ownFields, $z.looseObject({}));
const $check1 = $z.preprocess($ownFields, $z.looseObject({ ["cycleAt"]: $z.number().refine(globalThis.Number.isInteger).optional() }));
const $check2 = $preserve($z.unknown(), (value: unknown): boolean => $check0.safeParse(value).success ? $check1.safeParse(value).success : true);
const $check3 = $z.preprocess($ownFields, $z.looseObject({}));
const $check4 = $z.string();
const $check5 = $z.preprocess($ownFields, $z.looseObject({ ["base"]: $preserve($z.string(), (value: unknown): boolean => !$check4.safeParse(value).success).nullable().optional() }));
const $check6 = $preserve($z.unknown(), (value: unknown): boolean => $check3.safeParse(value).success ? $check5.safeParse(value).success : true);
const $reference7 = $preserve($z.preprocess($ownFields, $z.strictObject({
	["below"]: $preserve($z.array($z.number().min(1).refine(globalThis.Number.isInteger)), (value: unknown): boolean => globalThis.Array.isArray(value) && new globalThis.Set(value.map((item) => globalThis.JSON.stringify($jsonKey(item)))).size === value.length),
	["above"]: $preserve($z.array($z.preprocess($ownFields, $z.strictObject({
		["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
		["parent"]: $z.number().min(1).refine(globalThis.Number.isInteger)
	}))), (value: unknown): boolean => globalThis.Array.isArray(value) && new globalThis.Set(value.map((item) => globalThis.JSON.stringify($jsonKey(item)))).size === value.length),
	["base"]: $z.preprocess($ownFields, $z.strictObject({
		["branch"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["match"]: $z.union([
			$z.literal("none"),
			$z.literal("ambiguous"),
			$z.literal("unconfirmed")
		])
	})).nullable(),
	["cycleAt"]: $z.number().min(1).refine(globalThis.Number.isInteger).nullable(),
	["aboveUnconfirmed"]: $z.boolean(),
	["truncated"]: $z.boolean()
})), (value: unknown): boolean => $check2.safeParse(value).success ? $check6.safeParse(value).success : true);
const $reference8 = $z.preprocess($ownFields, $z.strictObject({
	["symbols"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)),
	["outside"]: $z.number().min(0).refine(globalThis.Number.isInteger)
}));
const $check9 = $z.preprocess($ownFields, $z.looseObject({}));
const $check10 = $z.preprocess($ownFields, $z.looseObject({
	["level"]: $z.literal("symbol-disjoint").optional(),
	["a"]: $z.unknown(),
	["b"]: $z.unknown()
}));
const $check11 = $preserve($z.unknown(), (value: unknown): boolean => $check9.safeParse(value).success ? $check10.safeParse(value).success : true);
const $check12 = $z.preprocess($ownFields, $z.looseObject({}));
const $check13 = $z.preprocess($ownFields, $z.looseObject({
	["level"]: $z.literal("symbol-overlapping").optional(),
	["a"]: $z.unknown(),
	["b"]: $z.unknown(),
	["shared"]: $z.unknown()
}));
const $check14 = $preserve($z.unknown(), (value: unknown): boolean => $check12.safeParse(value).success ? $check13.safeParse(value).success : true);
const $check15 = $z.preprocess($ownFields, $z.looseObject({}));
const $check16 = $z.preprocess($ownFields, $z.looseObject({
	["level"]: $z.literal("undetermined").optional(),
	["code"]: $z.unknown(),
	["reason"]: $z.unknown()
}));
const $check17 = $preserve($z.unknown(), (value: unknown): boolean => $check15.safeParse(value).success ? $check16.safeParse(value).success : true);
const $reference18 = $preserve($z.preprocess($ownFields, $z.strictObject({
	["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["level"]: $z.union([
		$z.literal("symbol-disjoint"),
		$z.literal("symbol-overlapping"),
		$z.literal("undetermined")
	]),
	["a"]: $reference8.optional(),
	["b"]: $reference8.optional(),
	["shared"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)).min(1).optional(),
	["code"]: $z.union([
		$z.literal("symbols.not_analysed"),
		$z.literal("graft.not_resolved"),
		$z.literal("language.unsupported"),
		$z.literal("graft.outline_failed"),
		$z.literal("graft.outline_timeout"),
		$z.literal("graft.outline_refused"),
		$z.literal("graft.outline_partial"),
		$z.literal("graft.outline_unreadable"),
		$z.literal("budget.spent"),
		$z.literal("gh.head_unknown"),
		$z.literal("gh.head_moved"),
		$z.literal("gh.base_unknown"),
		$z.literal("git.head_missing"),
		$z.literal("git.base_missing"),
		$z.literal("git.merge_base"),
		$z.literal("git.diff_failed"),
		$z.literal("git.show_failed"),
		$z.literal("git.binary"),
		$z.literal("symbols.outside"),
		$z.literal("symbols.file_unchanged"),
		$z.literal("gh.remote_failed"),
		$z.literal("gh.rate_limited"),
		$z.literal("gh.timeout"),
		$z.literal("gh.budget_spent"),
		$z.literal("gh.compare_unpinned"),
		$z.literal("gh.compare_incomplete"),
		$z.literal("gh.patch_unavailable"),
		$z.literal("gh.content_too_large"),
		$z.literal("git.partial_clone")
	]).optional(),
	["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
	["github"]: $preserve($z.array($z.union([$z.literal("a"), $z.literal("b")])).min(1).max(2), (value: unknown): boolean => globalThis.Array.isArray(value) && new globalThis.Set(value.map((item) => globalThis.JSON.stringify($jsonKey(item)))).size === value.length).optional()
})), (value: unknown): boolean => [
	$check11.safeParse(value).success,
	$check14.safeParse(value).success,
	$check17.safeParse(value).success
].filter(globalThis.Boolean).length === 1);
const $reference19 = $z.preprocess($ownFields, $z.strictObject({
	["level"]: $z.union([
		$z.literal("symbol-disjoint"),
		$z.literal("symbol-overlapping"),
		$z.literal("undetermined")
	]),
	["files"]: $z.array($reference18).min(1)
}));
const $reference20 = $z.xor([
	$z.preprocess($ownFields, $z.strictObject({ ["result"]: $z.literal("clean") })),
	$z.preprocess($ownFields, $z.strictObject({
		["result"]: $z.literal("conflicted"),
		["paths"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1))
	})),
	$z.preprocess($ownFields, $z.strictObject({
		["result"]: $z.literal("unavailable"),
		["code"]: $z.union([
			$z.literal("merge.not_run"),
			$z.literal("merge.budget_spent"),
			$z.literal("git.merge_tree_unsupported"),
			$z.literal("git.merge_tree_failed"),
			$z.literal("git.timeout"),
			$z.literal("git.head_missing"),
			$z.literal("git.fetch_failed"),
			$z.literal("git.head_moved"),
			$z.literal("merge.scratch_failed"),
			$z.literal("git.shallow_clone"),
			$z.literal("git.partial_clone")
		]),
		["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
	}))
]);
const $check21 = $z.preprocess($ownFields, $z.looseObject({}));
const $check22 = $z.preprocess($ownFields, $z.looseObject({
	["available"]: $z.literal(true).optional(),
	["self"]: $z.unknown(),
	["stack"]: $z.unknown(),
	["openPullRequests"]: $z.unknown(),
	["limit"]: $z.unknown(),
	["truncated"]: $z.unknown(),
	["overlapping"]: $z.unknown(),
	["conflicts"]: $z.unknown(),
	["waves"]: $z.unknown(),
	["undetermined"]: $z.unknown(),
	["symbolAnalysis"]: $z.unknown(),
	["baseMerge"]: $z.unknown(),
	["mergeAnalysis"]: $z.unknown()
}));
const $check23 = $preserve($z.unknown(), (value: unknown): boolean => $check21.safeParse(value).success ? $check22.safeParse(value).success : true);
const $check24 = $z.preprocess($ownFields, $z.looseObject({}));
const $check25 = $z.preprocess($ownFields, $z.looseObject({
	["available"]: $z.literal(false).optional(),
	["code"]: $z.unknown(),
	["reason"]: $z.unknown()
}));
const $check26 = $z.preprocess($ownFields, $z.looseObject({}));
const $check27 = $z.preprocess($ownFields, $z.looseObject({ ["stack"]: $z.unknown() }));
const $check28 = $preserve($z.unknown(), (value: unknown): boolean => $check26.safeParse(value).success ? $check27.safeParse(value).success : true);
const $check29 = $preserve($z.unknown(), (value: unknown): boolean => ($check24.safeParse(value).success ? $check25.safeParse(value).success : true) && !$check28.safeParse(value).success);
const $check30 = $z.preprocess($ownFields, $z.looseObject({}));
const $check31 = $z.preprocess($ownFields, $z.looseObject({ ["reason"]: $z.unknown() }));
const $check32 = $preserve($z.unknown(), (value: unknown): boolean => $check30.safeParse(value).success ? $check31.safeParse(value).success : true);
const $check33 = $z.preprocess($ownFields, $z.looseObject({}));
const $check34 = $z.preprocess($ownFields, $z.looseObject({ ["status"]: $z.literal("complete").optional() }));
const $check35 = $preserve($z.unknown(), (value: unknown): boolean => $check33.safeParse(value).success ? $check34.safeParse(value).success : true);
const $check36 = $z.preprocess($ownFields, $z.looseObject({}));
const $check37 = $z.preprocess($ownFields, $z.looseObject({
	["merge_base"]: $z.string().optional(),
	["target_commit"]: $z.string().optional()
}));
const $check38 = $z.preprocess($ownFields, $z.looseObject({}));
const $check39 = $z.preprocess($ownFields, $z.looseObject({ ["reason"]: $z.unknown() }));
const $check40 = $preserve($z.unknown(), (value: unknown): boolean => $check38.safeParse(value).success ? $check39.safeParse(value).success : true);
const $check41 = $preserve($z.unknown(), (value: unknown): boolean => ($check36.safeParse(value).success ? $check37.safeParse(value).success : true) && !$check40.safeParse(value).success);
const $check42 = $z.string();
const $check43 = $z.string().refine((value) => $checkFormat("date-time", value), "date-time");
const $check44 = $z.string();
const $check45 = $z.string().refine((value) => $checkFormat("date-time", value), "date-time");
const $check46 = $z.string();
const $check47 = $z.string().refine((value) => $checkFormat("date-time", value), "date-time");
const $contract = $preserve($z.preprocess($ownFields, $z.looseObject({
	["event"]: $z.literal("result"),
	["t"]: $z.number().min(0).refine(globalThis.Number.isInteger),
	["seq"]: $z.number().min(1).refine(globalThis.Number.isInteger),
	["run"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["range"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
	["overlap"]: $preserve($z.preprocess($ownFields, $z.looseObject({
		["available"]: $z.boolean(),
		["code"]: $z.union([
			$z.literal("gh.not_found"),
			$z.literal("gh.unauthenticated"),
			$z.literal("gh.rate_limited"),
			$z.literal("gh.no_remote"),
			$z.literal("gh.list_failed"),
			$z.literal("gh.list_unreadable")
		]).optional(),
		["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
		["summary"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["self"]: $z.number().refine(globalThis.Number.isInteger).nullable().optional(),
		["stack"]: $reference7.nullable().optional(),
		["openPullRequests"]: $z.number().min(0).refine(globalThis.Number.isInteger).optional(),
		["limit"]: $z.number().min(1).refine(globalThis.Number.isInteger).optional(),
		["truncated"]: $z.boolean().optional(),
		["overlapping"]: $z.array($z.preprocess($ownFields, $z.looseObject({
			["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["title"]: $z.string(),
			["isDraft"]: $z.boolean(),
			["sharedFiles"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)).min(1),
			["symbolLevel"]: $reference19,
			["merge"]: $reference20
		}))).optional(),
		["conflicts"]: $z.array($z.preprocess($ownFields, $z.looseObject({
			["a"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["b"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["sharedFiles"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)).min(1),
			["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["symbolLevel"]: $reference19,
			["merge"]: $reference20
		}))).optional(),
		["waves"]: $z.array($z.preprocess($ownFields, $z.looseObject({
			["wave"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["pullRequests"]: $z.array($z.number().min(1).refine(globalThis.Number.isInteger)).min(1)
		}))).optional(),
		["undetermined"]: $z.array($z.preprocess($ownFields, $z.looseObject({
			["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["title"]: $z.string(),
			["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
		}))).optional(),
		["symbolAnalysis"]: $z.preprocess($ownFields, $z.strictObject({
			["outlinesRun"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["outlineBudget"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["outlineTimeoutMs"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["remoteCalls"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["remoteBudget"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["remoteTimeoutMs"]: $z.number().min(0).refine(globalThis.Number.isInteger)
		})).optional(),
		["baseMerge"]: $reference20.optional(),
		["mergeAnalysis"]: $z.preprocess($ownFields, $z.strictObject({
			["fetch"]: $z.boolean(),
			["mergesRun"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["mergeBudget"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["mergeTimeoutMs"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["fetched"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["fetchBudget"]: $z.number().min(0).refine(globalThis.Number.isInteger),
			["fetchTimeoutMs"]: $z.number().min(0).refine(globalThis.Number.isInteger)
		})).optional()
	})), (value: unknown): boolean => [$check23.safeParse(value).success, $check29.safeParse(value).success].filter(globalThis.Boolean).length === 1),
	["merged_since_base"]: $preserve($z.preprocess($ownFields, $z.strictObject({
		["status"]: $z.union([
			$z.literal("complete"),
			$z.literal("partial"),
			$z.literal("unavailable")
		]),
		["merge_base"]: $z.string().regex(globalThis.RegExp("^(?:[0-9a-f]{40}|[0-9a-f]{64})$", "u")).nullable(),
		["target_commit"]: $z.string().regex(globalThis.RegExp("^(?:[0-9a-f]{40}|[0-9a-f]{64})$", "u")).nullable(),
		["target_ref"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
		["target_branch"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).nullable(),
		["repository"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).nullable(),
		["pull_requests"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["base_branch"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["integration_commit"]: $z.string().regex(globalThis.RegExp("^(?:[0-9a-f]{40}|[0-9a-f]{64})$", "u")),
			["shared_files"]: $preserve($z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)).min(1), (value: unknown): boolean => globalThis.Array.isArray(value) && new globalThis.Set(value.map((item) => globalThis.JSON.stringify($jsonKey(item)))).size === value.length)
		}))),
		["reason"]: $z.preprocess($ownFields, $z.strictObject({
			["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
		})).optional()
	})), (value: unknown): boolean => $check35.safeParse(value).success ? $check41.safeParse(value).success : $check32.safeParse(value).success),
	["linked_issues"]: $z.preprocess($ownFields, $z.strictObject({
		["status"]: $z.union([
			$z.literal("available"),
			$z.literal("partial"),
			$z.literal("unavailable")
		]),
		["issues"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["repository"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["state"]: $z.union([$z.literal("open"), $z.literal("closed")]).nullable(),
			["pull_requests"]: $preserve($z.array($z.number().min(1).refine(globalThis.Number.isInteger)).min(1), (value: unknown): boolean => globalThis.Array.isArray(value) && new globalThis.Set(value.map((item) => globalThis.JSON.stringify($jsonKey(item)))).size === value.length),
			["blocked_by"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)).optional(),
			["unavailable"]: $z.preprocess($ownFields, $z.strictObject({
				["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
			})).optional()
		}))),
		["unavailable_pull_requests"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["reason"]: $z.preprocess($ownFields, $z.strictObject({
				["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
			}))
		}))).optional(),
		["limit_reached"]: $z.boolean().optional()
	})).optional(),
	["new_uses"]: $z.preprocess($ownFields, $z.strictObject({
		["request_limit"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["requests_attempted"]: $z.number().min(0).refine(globalThis.Number.isInteger),
		["max_patch_bytes"]: $z.number().min(1).refine(globalThis.Number.isInteger),
		["listing_truncated"]: $z.boolean(),
		["wave_subject"]: $z.number().min(1).refine(globalThis.Number.isInteger).nullable(),
		["possible_subjects"]: $z.array($z.number().min(1).refine(globalThis.Number.isInteger)),
		["scanned"]: $z.array($z.number().min(1).refine(globalThis.Number.isInteger)),
		["hits"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["file"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["line"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["symbol"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
		}))),
		["unavailable"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
		})))
	})).optional(),
	["pull_timeline"]: $z.preprocess($ownFields, $z.strictObject({
		["evaluated_at"]: $preserve($z.string(), (value: unknown): boolean => $check42.safeParse(value).success ? $check43.safeParse(value).success : true),
		["subject"]: $z.preprocess($ownFields, $z.strictObject({
			["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["parent"]: $z.number().min(1).refine(globalThis.Number.isInteger).optional()
		})).optional(),
		["pull_requests"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["title"]: $z.string(),
			["group"]: $z.union([
				$z.literal("stack"),
				$z.literal("open"),
				$z.literal("merged")
			]),
			["opened_at"]: $preserve($z.string(), (value: unknown): boolean => $check44.safeParse(value).success ? $check45.safeParse(value).success : true),
			["merged_at"]: $preserve($z.string(), (value: unknown): boolean => $check46.safeParse(value).success ? $check47.safeParse(value).success : true).nullable(),
			["parent"]: $z.number().min(1).refine(globalThis.Number.isInteger).optional()
		}))),
		["unavailable"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["reason"]: $z.preprocess($ownFields, $z.strictObject({
				["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
			}))
		})))
	})).optional(),
	["issue_mentions"]: $z.preprocess($ownFields, $z.strictObject({
		["status"]: $z.union([
			$z.literal("available"),
			$z.literal("partial"),
			$z.literal("unavailable")
		]),
		["repository"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
		["reason"]: $z.preprocess($ownFields, $z.strictObject({
			["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
			["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
		})).optional(),
		["terms"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["kind"]: $z.union([$z.literal("path"), $z.literal("symbol")]),
			["name"]: $z.string(),
			["status"]: $z.union([
				$z.literal("available"),
				$z.literal("common"),
				$z.literal("partial"),
				$z.literal("unavailable")
			]),
			["candidates"]: $z.number().min(0).refine(globalThis.Number.isInteger).nullable(),
			["reason"]: $z.preprocess($ownFields, $z.strictObject({
				["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
			})).optional(),
			["issues"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
				["title"]: $z.string()
			})))
		})))
	})).optional(),
	["pull_contacts"]: $z.preprocess($ownFields, $z.strictObject({
		["ownership"]: $z.preprocess($ownFields, $z.strictObject({
			["status"]: $z.union([
				$z.literal("available"),
				$z.literal("missing"),
				$z.literal("unavailable")
			]),
			["base_commit"]: $z.string().nullable(),
			["source"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1).optional(),
			["reason"]: $z.preprocess($ownFields, $z.strictObject({
				["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
			})).optional()
		})),
		["pull_requests"]: $z.array($z.preprocess($ownFields, $z.strictObject({
			["number"]: $z.number().min(1).refine(globalThis.Number.isInteger),
			["relations"]: $preserve($z.array($z.union([
				$z.literal("overlapping"),
				$z.literal("stacked"),
				$z.literal("merged")
			])).min(1), (value: unknown): boolean => globalThis.Array.isArray(value) && new globalThis.Set(value.map((item) => globalThis.JSON.stringify($jsonKey(item)))).size === value.length),
			["author"]: $z.string().nullable(),
			["requested_reviewers"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["kind"]: $z.union([$z.literal("account"), $z.literal("team")]),
				["name"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
			}))).nullable(),
			["reviewers_truncated"]: $z.boolean(),
			["declared_owners"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["path"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["owners"]: $z.array($z.string().refine((value: string) => globalThis.Array.from(value).length >= 1))
			}))),
			["unavailable"]: $z.preprocess($ownFields, $z.strictObject({
				["code"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1),
				["reason"]: $z.string().refine((value: string) => globalThis.Array.from(value).length >= 1)
			})).optional()
		})))
	})).optional(),
	["digest"]: $z.string().regex(globalThis.RegExp("^[0-9a-f]{64}$", "u")),
	["_schema"]: $z.preprocess($ownFields, $z.strictObject({
		["id"]: $z.literal("footprint.overlap"),
		["version"]: $z.literal("2.10.0")
	}))
})), (value: unknown): boolean => true);
export { $contract as Wire };

/** Generated from spec/footprint.graphql. */
export type Shape_fileLevel = {
    path: string;
    level: "symbol-disjoint" | "symbol-overlapping" | "undetermined";
    a?: Shape_touched;
    b?: Shape_touched;
    shared?: string[];
    code?: "symbols.not_analysed" | "graft.not_resolved" | "language.unsupported" | "graft.outline_failed" | "graft.outline_timeout" | "graft.outline_refused" | "graft.outline_partial" | "graft.outline_unreadable" | "budget.spent" | "gh.head_unknown" | "gh.head_moved" | "gh.base_unknown" | "git.head_missing" | "git.base_missing" | "git.merge_base" | "git.diff_failed" | "git.show_failed" | "git.binary" | "symbols.outside" | "symbols.file_unchanged" | "gh.remote_failed" | "gh.rate_limited" | "gh.timeout" | "gh.budget_spent" | "gh.compare_unpinned" | "gh.compare_incomplete" | "gh.patch_unavailable" | "gh.content_too_large" | "git.partial_clone";
    reason?: string;
    github?: ("a" | "b")[];
};
export type Shape_merge = {
    result: "clean";
} | {
    result: "conflicted";
    paths: string[];
} | {
    result: "unavailable";
    code: "merge.not_run" | "merge.budget_spent" | "git.merge_tree_unsupported" | "git.merge_tree_failed" | "git.timeout" | "git.head_missing" | "git.fetch_failed" | "git.head_moved" | "merge.scratch_failed" | "git.shallow_clone" | "git.partial_clone";
    reason: string;
};
export type Shape_stack = {
    below: number[];
    above: {
        number: number;
        parent: number;
    }[];
    base: {
        branch: string;
        match: "none" | "ambiguous" | "unconfirmed";
    } | null;
    cycleAt: number | null;
    aboveUnconfirmed: boolean;
    truncated: boolean;
};
export type Shape_symbolLevel = {
    level: "symbol-disjoint" | "symbol-overlapping" | "undetermined";
    files: Shape_fileLevel[];
};
export type Shape_touched = {
    symbols: string[];
    outside: number;
};
export type Wire = {
    [key: string]: unknown;
    event: "result";
    t: number;
    seq: number;
    run: string;
    range: string;
    overlap: {
        [key: string]: unknown;
        available: boolean;
        code?: "gh.not_found" | "gh.unauthenticated" | "gh.rate_limited" | "gh.no_remote" | "gh.list_failed" | "gh.list_unreadable";
        reason?: string;
        summary: string;
        self?: number | null;
        stack?: Shape_stack | null;
        openPullRequests?: number;
        limit?: number;
        truncated?: boolean;
        overlapping?: {
            [key: string]: unknown;
            number: number;
            title: string;
            isDraft: boolean;
            sharedFiles: string[];
            symbolLevel: Shape_symbolLevel;
            merge: Shape_merge;
        }[];
        conflicts?: {
            [key: string]: unknown;
            a: number;
            b: number;
            sharedFiles: string[];
            reason: string;
            symbolLevel: Shape_symbolLevel;
            merge: Shape_merge;
        }[];
        waves?: {
            [key: string]: unknown;
            wave: number;
            pullRequests: number[];
        }[];
        undetermined?: {
            [key: string]: unknown;
            number: number;
            title: string;
            reason: string;
        }[];
        symbolAnalysis?: {
            outlinesRun: number;
            outlineBudget: number;
            outlineTimeoutMs: number;
            remoteCalls: number;
            remoteBudget: number;
            remoteTimeoutMs: number;
        };
        baseMerge?: Shape_merge;
        mergeAnalysis?: {
            fetch: boolean;
            mergesRun: number;
            mergeBudget: number;
            mergeTimeoutMs: number;
            fetched: number;
            fetchBudget: number;
            fetchTimeoutMs: number;
        };
    };
    merged_since_base: {
        status: "complete" | "partial" | "unavailable";
        merge_base: string | null;
        target_commit: string | null;
        target_ref: string;
        target_branch: string | null;
        repository: string | null;
        pull_requests: {
            number: number;
            base_branch: string;
            integration_commit: string;
            shared_files: string[];
        }[];
        reason?: {
            code: string;
            reason: string;
        };
    };
    linked_issues?: {
        status: "available" | "partial" | "unavailable";
        issues: {
            repository: string;
            number: number;
            state: "open" | "closed" | null;
            pull_requests: number[];
            blocked_by?: string[];
            unavailable?: {
                code: string;
                reason: string;
            };
        }[];
        unavailable_pull_requests?: {
            number: number;
            reason: {
                code: string;
                reason: string;
            };
        }[];
        limit_reached?: boolean;
    };
    new_uses?: {
        request_limit: number;
        requests_attempted: number;
        max_patch_bytes: number;
        listing_truncated: boolean;
        wave_subject: number | null;
        possible_subjects: number[];
        scanned: number[];
        hits: {
            number: number;
            file: string;
            line: number;
            symbol: string;
        }[];
        unavailable: {
            number: number;
            code: string;
            reason: string;
        }[];
    };
    pull_timeline?: {
        evaluated_at: string;
        subject?: {
            number: number;
            parent?: number;
        };
        pull_requests: {
            number: number;
            title: string;
            group: "stack" | "open" | "merged";
            opened_at: string;
            merged_at: string | null;
            parent?: number;
        }[];
        unavailable: {
            number: number;
            reason: {
                code: string;
                reason: string;
            };
        }[];
    };
    issue_mentions?: {
        status: "available" | "partial" | "unavailable";
        repository?: string;
        reason?: {
            code: string;
            reason: string;
        };
        terms: {
            kind: "path" | "symbol";
            name: string;
            status: "available" | "common" | "partial" | "unavailable";
            candidates: number | null;
            reason?: {
                code: string;
                reason: string;
            };
            issues: {
                number: number;
                title: string;
            }[];
        }[];
    };
    pull_contacts?: {
        ownership: {
            status: "available" | "missing" | "unavailable";
            base_commit: string | null;
            source?: string;
            reason?: {
                code: string;
                reason: string;
            };
        };
        pull_requests: {
            number: number;
            relations: ("overlapping" | "stacked" | "merged")[];
            author: string | null;
            requested_reviewers: {
                kind: "account" | "team";
                name: string;
            }[] | null;
            reviewers_truncated: boolean;
            declared_owners: {
                path: string;
                owners: string[];
            }[];
            unavailable?: {
                code: string;
                reason: string;
            };
        }[];
    };
    digest: string;
    _schema: {
        id: "footprint.overlap";
        version: "2.10.0";
    };
};

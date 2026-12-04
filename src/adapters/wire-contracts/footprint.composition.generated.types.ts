/** Generated from spec/footprint.graphql. */
export type Shape_commit = string | null;
export type NonNull_commit = string;
export type Shape_configEdit = {
    path: (string | number | Shape_configYamlKey)[];
    before: Shape_configValueSnapshot;
    after: Shape_configValueSnapshot;
    dependency_bump: boolean;
};
export type Shape_configExactNumber = {
    kind: "number";
    decimal: string;
};
export type Shape_configFile = {
    path: string;
    previous_path?: string;
    format: "json" | "yaml";
    status: "parsed" | "unparsed" | "unavailable";
    hunks: unknown[] | null;
    reason?: Shape_failure;
    issues?: Shape_configIssue[];
};
export type Shape_configHunk = {
    base: Shape_lineRange;
    head: Shape_lineRange;
    edits: Shape_configEdit[];
};
export type Shape_configHunkRange = {
    base: Shape_lineRange;
    head: Shape_lineRange;
};
export type Shape_configIssue = {
    side: "base" | "head";
    code: string;
    reason: string;
};
export type Shape_configPresentValue = {
    kind: "value";
    value: unknown | null;
} | Shape_configExactNumber | {
    kind: "mapping";
    entries: {
        key: string | number | boolean | Shape_configExactNumber | Shape_configYamlFloatKey | null;
        value: Shape_configPresentValue;
    }[];
} | {
    kind: "sequence";
    items: Shape_configPresentValue[];
};
export type Shape_configValueSnapshot = {
    kind: "absent";
} | Shape_configPresentValue;
export type Shape_configYamlFloatKey = {
    kind: "yaml_float";
    value: number | Shape_configExactNumber;
};
export type Shape_configYamlKey = {
    kind: "yaml_key";
    value: number | boolean | Shape_configExactNumber | null;
    yaml_type?: "float";
};
export type Shape_failure = {
    code: string;
    reason: string;
};
export type Shape_hunk = {
    base: Shape_lineRange;
    head: Shape_lineRange;
    side: "base" | "head";
    placement: Shape_placement;
};
export type Shape_lineRange = {
    start: number;
    count: number;
};
export type Shape_markdownFile = {
    path: string;
    previous_path?: string;
    hunks: Shape_markdownHunk[] | null;
    reason?: Shape_failure;
};
export type Shape_markdownHunk = {
    base: Shape_lineRange;
    head: Shape_lineRange;
    locations: Shape_markdownLocation[];
};
export type Shape_markdownLocation = {
    kind: "heading";
    path: string[];
    line: number;
    new: boolean;
} | Shape_outside | Shape_unplaced;
export type Shape_outside = {
    kind: "outside";
};
export type Shape_placement = {
    kind: "symbol";
    name: string;
    symbol_kind: string;
} | Shape_outside | Shape_unplaced;
export type Shape_sourceFile = {
    path: string;
    previous_path?: string;
    hunks: Shape_hunk[] | null;
    reason?: Shape_failure;
};
export type Shape_testDeclaration = {
    path: string;
    name: string;
    line: number;
};
export type Shape_unplaced = {
    kind: "unplaced";
    code: string;
    reason: string;
};
export type Wire = {
    [key: string]: unknown;
    event: "result";
    t: number;
    seq: number;
    run: string;
    range: string;
    composition: {
        [key: string]: unknown;
        files: number;
        added: number;
        removed: number;
        binaryFiles: number;
        byCategory: {
            [key: string]: unknown;
            category: "source" | "test" | "docs" | "config" | "ci" | "generated" | "assets";
            files: number;
            added: number;
            removed: number;
            share: number;
        }[];
    };
    gut_check: {
        [key: string]: unknown;
        headline: string;
        flags: string[];
    };
    structural: {
        [key: string]: unknown;
        available: boolean;
        structural?: number;
        formatting?: number;
        symbolsAdded?: number;
        symbolsRemoved?: number;
        symbolsChanged?: number;
        breakingChanges?: string[];
    };
    hunk_placements: {
        base_commit: NonNull_commit | null;
        head_commit: NonNull_commit | null;
        outline_budget: number;
        outlines_run: number;
        files: Shape_sourceFile[];
    };
    markdown_placements: {
        base_commit: NonNull_commit | null;
        head_commit: NonNull_commit | null;
        files: Shape_markdownFile[];
    };
    config_placements: {
        base_commit: NonNull_commit | null;
        head_commit: NonNull_commit | null;
        files: Shape_configFile[];
    };
    test_declarations: {
        added: Shape_testDeclaration[];
        removed: Shape_testDeclaration[];
        unavailable: {
            path: string;
            side: "base" | "head" | "both";
            code: string;
            reason: string;
        }[];
    };
    moved_blocks: {
        status: "available" | "partial" | "unavailable";
        added: number;
        removed: number;
        files: {
            path: string;
            added: number;
            removed: number;
            sources: string[];
        }[];
        unmeasured: string[];
        reason?: {
            code: string;
            reason: string;
        };
    };
    whitespace: {
        status: "available" | "partial" | "unavailable";
        added: number;
        removed: number;
        reason?: string;
        files: ({
            path: string;
            status: "measured";
            added: number;
            removed: number;
        } | {
            path: string;
            status: "not_applicable";
        } | {
            path: string;
            status: "unavailable";
            reason: "increased_count" | "identity_changed" | "numstat_failed";
        })[];
    };
    target_containment: {
        target_ref: string;
        target_commit: NonNull_commit | null;
        status: "contained" | "not_contained" | "unavailable" | "no_changes";
        contained_files: string[];
        unavailable_files: string[];
        merged_pull_requests: number[];
    };
    digest: string;
    _schema: {
        id: "footprint.composition";
        version: "1.7.0";
    };
};

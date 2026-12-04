/** Generated from spec/footprint.graphql. */
export type Shape_commit = string;
export type Shape_contribution_failure = {
    code: string;
    reason: string;
};
export type Shape_symbols = {
    symbol: string;
    file: string;
    kind?: string;
    signature?: string;
    previous_signature?: string;
    call_site_counts?: {
        test: number;
        non_test: number;
    };
    call_sites?: {
        file: string;
        line: number;
        system: string;
        mitigation: string;
        mitigation_basis: "declaring_file" | "test_file" | "other_system" | "unassigned";
    }[];
}[];
export type Wire = {
    [key: string]: unknown;
    event: "result";
    t: number;
    seq: number;
    run: string;
    range: string;
    target_identifier_matches?: {
        target_commit: Shape_commit;
        repository: string | null;
        status: "available" | "partial" | "unavailable";
        skipped_candidate_files: number;
        reason?: Shape_contribution_failure;
        symbols: {
            symbol: string;
            matches: {
                file: string;
                line: number;
            }[];
        }[];
    };
    contributions?: {
        base_commit: Shape_commit | null;
        unavailable?: Shape_contribution_failure;
        files: {
            path: string;
            previous_path?: string;
            file_author: string | null;
            lines: {
                line: number;
                base_line: number | null;
                contributor: string | null;
            }[];
            unavailable?: Shape_contribution_failure;
        }[];
    };
    codeowners?: {
        status: "available";
        base_commit: Shape_commit;
        source: ".github/CODEOWNERS" | "CODEOWNERS" | "docs/CODEOWNERS";
        files: {
            path: string;
            owners: string[];
        }[];
    } | {
        status: "missing";
        base_commit: Shape_commit;
    } | {
        status: "unavailable";
        base_commit: Shape_commit | null;
        reason: {
            code: string;
            reason: string;
        };
    };
    exports: {
        [key: string]: unknown;
        available: boolean;
        reason?: {
            [key: string]: unknown;
            code: "graft.not_resolved" | "graft.exports_failed" | "graft.output_unreadable" | "graft.schema_mismatch" | "range.unresolved";
            detail: string;
        };
        base?: string;
        head?: string;
        added?: Shape_symbols;
        added_export_mentions?: {
            status: "available" | "partial" | "unavailable";
            symbols: {
                symbol: string;
                file: string;
                test_lines: number;
                non_test_lines: number;
            }[];
        };
        removed?: Shape_symbols;
        signature_changed?: Shape_symbols;
        counts?: {
            added: number;
            removed: number;
            signature_changed: number;
            call_sites?: number;
        };
        semver_impact?: string | null;
        call_site_scan?: {
            available: boolean;
            method: "identifier_scan";
            files_scanned?: number;
            files_skipped?: {
                binary: number;
                unreadable: number;
            };
            reason?: {
                code: "scan.not_run" | "scan.ls_files_failed";
                detail: string;
            };
        };
        call_site_systems?: {
            rule: "path_prefix" | "workspace_package_or_path_prefix";
            unavailable_workspace_manifests?: {
                path: string;
                reason: string;
            }[];
            rule_detail: string;
            mitigation_rule: string;
            unassigned: "(unassigned)";
            systems: {
                system: string;
                call_sites: number;
            }[];
        };
        contract?: {
            id: "graft.cli.struct_exports";
            version: "1.0.0";
        };
    };
    unanalysed_languages: {
        extension: string;
        count: number;
    }[];
    digest: string;
    _schema: {
        id: "footprint.blast_radius";
        version: "1.7.0";
    };
};

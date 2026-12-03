/** Generated from spec/footprint.graphql. */
export type Wire = {
    event: "result";
    t: number;
    seq: number;
    run: string;
    pull_request: number;
    action: "created" | "updated";
    adopted: boolean;
    dry_run: boolean;
    comment: {
        id: number | null;
        url: string | null;
    };
    head_sha: string;
    row: {
        timestamp: string;
        sha: string;
        change: string;
        reason: string;
        remarks: string;
    };
    changelog: {
        rows: number;
        carried: number;
        dropped: number;
    };
    chars: number;
    limit: 65536;
    _schema: {
        id: "footprint.comment";
        version: "1.0.0";
    };
};

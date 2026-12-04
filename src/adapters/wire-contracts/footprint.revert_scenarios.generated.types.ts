/** Generated from spec/footprint.graphql. */
export type Wire = {
    event: "result";
    t: number;
    seq: number;
    run: string;
    range: string;
    target_commit: string | null;
    subject_commit: string | null;
    checkpoints: ({
        wave: number;
        pull_requests: number[];
        result: "clean";
    } | {
        wave: number;
        pull_requests: number[];
        result: "conflicted";
        paths: string[];
    } | {
        wave: number;
        pull_requests: number[];
        result: "unavailable";
        code: string;
        reason: string;
    })[];
    excluded_pull_requests: {
        number: number;
        reason: string;
    }[];
    waves_limitation: string | null;
    markdown?: string;
    digest: string;
    _schema: {
        id: "footprint.revert_scenarios";
        version: "1.0.0";
    };
};

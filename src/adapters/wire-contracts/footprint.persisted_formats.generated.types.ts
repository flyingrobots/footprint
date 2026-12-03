/** Generated from spec/footprint.graphql. */
export type Shape_commit = string | null;
export type NonNull_commit = string;
export type Shape_range = {
    start: number;
    count: number;
};
export type Shape_text = string;
export type Wire = {
    event: "result";
    t: number;
    seq: number;
    run: Shape_text;
    range: Shape_text;
    base_commit: NonNull_commit | null;
    head_commit: NonNull_commit | null;
    hunks: {
        path: Shape_text;
        previous_path?: Shape_text;
        base: Shape_range;
        head: Shape_range;
        path_evidence: Shape_text[];
        lexical_types: {
            name: Shape_text;
            kind: Shape_text;
            side: "base" | "head";
            decoder_mentions: {
                file: Shape_text;
                line: number;
            }[];
        }[];
    }[];
    limitations: {
        code: Shape_text;
        reason: Shape_text;
    }[];
    markdown?: string;
    digest: string;
    _schema: {
        id: "footprint.persisted_formats";
        version: "1.0.0";
    };
};

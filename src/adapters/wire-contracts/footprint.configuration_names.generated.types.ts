/** Generated from spec/footprint.graphql. */
export type Wire = {
    event: "result";
    t: number;
    seq: number;
    run: string;
    range: string;
    base_commit: string | null;
    head_commit: string | null;
    names: {
        name: string;
        kind: "environment" | "flag";
        novelty: "new" | "unconfirmed";
        reads: {
            path: string;
            line: number;
        }[];
        mentions: {
            status: "available" | "partial" | "unavailable";
            files: string[];
        };
    }[];
    limitations: {
        stage: "added" | "base" | "mentions";
        reason: string;
        path?: string;
    }[];
    markdown?: string;
    digest: string;
    _schema: {
        id: "footprint.configuration_names";
        version: "1.0.0";
    };
};

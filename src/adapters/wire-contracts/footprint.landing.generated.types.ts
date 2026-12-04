/** Generated from spec/footprint.graphql. */
export type Wire = {
    [key: string]: unknown;
    event: "result";
    t: number;
    seq: number;
    run: string;
    range: string;
    before_merge: {
        [key: string]: unknown;
        items: {
            [key: string]: unknown;
            kind: "migration" | "generated" | "regenerate" | "contract";
            paths: string[];
            says: string;
        }[];
        guards: {
            [key: string]: unknown;
            path: string;
            kind: "migration" | "flag" | "version";
        }[];
        unguarded: boolean;
        unguarded_because: string;
    };
    after_merge: {
        [key: string]: unknown;
        read: {
            [key: string]: unknown;
            file: string;
            present: boolean;
            headings: string[];
        }[];
        steps: {
            [key: string]: unknown;
            step: string;
            file: string;
            heading: string;
        }[];
        declared: boolean;
        nothing_to_do: boolean;
        statement: string;
    };
    digest: string;
    _schema: {
        id: "footprint.landing";
        version: "1.1.0";
    };
};

/** Generated from spec/footprint.graphql. */
export type Shape_fact = {
    label: string;
    value: string | number;
    url: string;
    field: string;
};
export type Shape_limitation = {
    field: string;
    reason: string;
    url?: string;
};
export type Shape_package = {
    name: string;
    registry: "npm" | "crates.io" | "PyPI";
    manifest: string;
    requested: string;
    lockfile?: string;
    locked_version?: string;
    previous_version?: string;
    facts: Shape_fact[];
    limitations: Shape_limitation[];
};
export type Wire = {
    event: "result";
    t: number;
    seq: number;
    run: string;
    range: string;
    packages: Shape_package[];
    unavailable_manifests: string[];
    markdown?: string;
    digest: string;
    _schema: {
        id: "footprint.dependency_registry";
        version: "1.0.0";
    };
};

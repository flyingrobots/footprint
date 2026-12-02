import type { Failure } from "../symbols.ts";

export type ConfigValue = string | number | boolean | null | readonly ConfigValue[] | { readonly [key: string]: ConfigValue };

export interface ConfigSpan {
  readonly start: number;
  readonly end: number;
}

export type ConfigNode = ConfigSpan & (
  | { readonly kind: "scalar"; readonly value: string | number | boolean | null }
  | { readonly kind: "array"; readonly items: readonly ConfigNode[] }
  | { readonly kind: "object"; readonly entries: ReadonlyMap<string, ConfigNode> }
);

export type ConfigFormat = "json" | "yaml";

export type ConfigDocument =
  | { readonly kind: "parsed"; readonly root: ConfigNode }
  | { readonly kind: "absent" }
  | ({ readonly kind: "unparsed" } & Failure);

export interface ConfigDocumentsPort {
  read(path: string, format: ConfigFormat): Promise<ConfigDocument>;
}

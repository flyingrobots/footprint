import type { Failure } from "../symbols.ts";

export type ConfigValue = string | number | boolean | null | readonly ConfigValue[] | { readonly [key: string]: ConfigValue };
export interface ExactConfigNumber {
  readonly kind: "number";
  readonly decimal: string;
}

export interface YamlFloatKey {
  readonly kind: "yaml_float";
  readonly value: number | ExactConfigNumber;
}

export type ConfigMapKey = string | number | boolean | null | ExactConfigNumber | YamlFloatKey;

export interface ConfigEntry {
  readonly key: ConfigMapKey;
  readonly node: ConfigNode;
}

export interface ConfigSpan {
  readonly start: number;
  readonly end: number;
}

export type ConfigNode = ConfigSpan & {
  readonly keySpan?: ConfigSpan;
  /** The key of a property whose value resolves through a YAML alias. */
  readonly aliasKeySpan?: ConfigSpan;
  readonly aliasSpans?: readonly ConfigSpan[];
} & (
  | { readonly kind: "scalar"; readonly value: string | number | boolean | null }
  | ExactConfigNumber
  | { readonly kind: "array"; readonly items: readonly ConfigNode[] }
  | { readonly kind: "object"; readonly entries: ReadonlyMap<string, ConfigEntry> }
);

export type ConfigFormat = "json" | "yaml";

export interface YamlVersionDirective {
  readonly version: "1.1" | "1.2";
  readonly span: ConfigSpan;
  readonly alternate?: ConfigNode;
}

export type ConfigDocument =
  | { readonly kind: "parsed"; readonly root: ConfigNode; readonly yamlDirective?: YamlVersionDirective }
  | { readonly kind: "absent" }
  | ({ readonly kind: "unparsed" } & Failure);

export interface ConfigDocumentsPort {
  read(path: string, format: ConfigFormat): Promise<ConfigDocument>;
}

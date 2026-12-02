import type { ConfigMapKey } from "./ports/config.ts";

/** Keep a key's type in its comparison identity, including exact decimal keys. */
export function configKeyIdentity(key: ConfigMapKey): string {
  if (key === null) return "null";
  if (typeof key === "object") {
    if (key.kind === "yaml_float") return `float:${typeof key.value === "number" ? key.value : key.value.decimal}`;
    return `number:${key.decimal}`;
  }
  return `${typeof key}:${key}`;
}

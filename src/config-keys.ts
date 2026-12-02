import type { ConfigMapKey } from "./ports/config.ts";

/** Keep a key's type in its comparison identity, including exact decimal keys. */
export function configKeyIdentity(key: ConfigMapKey): string {
  if (key === null) return "null";
  if (typeof key === "object") return `number:${key.decimal}`;
  return `${typeof key}:${key}`;
}

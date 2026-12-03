import { writeFileSync } from "node:fs";
import { join } from "node:path";

/** Stand-in for CLI contracts that outline the simple fixture declarations in lib.ts. */
export function fakeOutlineGraft(dir: string): string {
  const path = join(dir, "fake-graft");
  writeFileSync(path, String.raw`#!/bin/sh
set -e
if [ "$#" -ne 6 ] || [ "$1" != --cwd ] || [ "$3" != read ] ||
  [ "$4" != outline ] || [ "$5" != lib.ts ] || [ "$6" != --json ]; then
  printf '%s\n' 'fake graft answers read outline lib.ts only' >&2
  exit 1
fi
if [ "$FAKE_GRAFT_LOCK" = 1 ]; then
  /bin/chmod 500 "$2"
fi
exec /usr/bin/awk '
BEGIN {
  print "{\"_schema\":{\"id\":\"graft.cli.read_outline\",\"version\":\"3.0.0\"},\"path\":\"lib.ts\",\"outline\":[],\"jumpTable\":["
}
/^export function [a-zA-Z0-9_]+\(/ {
  symbol = $3
  sub(/\(.*/, "", symbol)
  start = NR
}
/^}/ && start {
  if (rows++) printf ",\n"
  printf "{\"symbol\":\"%s\",\"kind\":\"function\",\"start\":%d,\"end\":%d}", symbol, start, NR
  start = 0
}
END { print "\n]}" }
' "$2/lib.ts"
`, { mode: 0o755 });
  return path;
}

import { expect, setDefaultTimeout, test } from "bun:test";
import { compareWhitespace } from "../src/whitespace.ts";

setDefaultTimeout(0);

test("subtracts filtered numstat for mixed, whitespace-only and unchanged counts", () => {
  const original = [
    { path: "mixed.ts", added: 4, removed: 2, binary: false },
    { path: "whitespace.ts", added: 2, removed: 2, binary: false },
    { path: "no-whitespace.md", added: 1, removed: 0, binary: false },
    { path: "binary.png", added: 0, removed: 0, binary: true },
  ];
  const normalized = [
    { path: "mixed.ts", added: 2, removed: 0, binary: false },
    { path: "no-whitespace.md", added: 1, removed: 0, binary: false },
    { path: "binary.png", added: 0, removed: 0, binary: true },
  ];
  expect(compareWhitespace(original, normalized)).toMatchObject({
    status: "available", added: 4, removed: 4,
    files: [
      { path: "mixed.ts", status: "measured", added: 2, removed: 2 },
      { path: "whitespace.ts", status: "measured", added: 2, removed: 2 },
      { path: "no-whitespace.md", status: "measured", added: 0, removed: 0 },
      { path: "binary.png", status: "not_applicable" },
    ],
  });
});

test("keeps a negative difference and changed rename pairing unavailable", () => {
  const original = [
    { path: "mixed.ts", added: 1, removed: 1, binary: false },
    { path: "new.ts", previousPath: "old.ts", added: 1, removed: 0, binary: false },
  ];
  const filtered = [
    { path: "mixed.ts", added: 2, removed: 0, binary: false },
    { path: "new.ts", previousPath: "different.ts", added: 0, removed: 0, binary: false },
  ];
  expect(compareWhitespace(original, filtered)).toMatchObject({
    status: "unavailable", added: 0, removed: 0,
    files: [
      { path: "mixed.ts", status: "unavailable", reason: "increased_count" },
      { path: "new.ts", status: "unavailable", reason: "identity_changed" },
    ],
  });
});

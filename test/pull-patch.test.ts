import { expect, setDefaultTimeout, test } from "bun:test";
import { addedPatchLines } from "../src/adapters/pull-patch.ts";

setDefaultTimeout(0);

const PATCH = [
  "diff --git a/old.ts b/new.ts",
  "similarity index 90%",
  "rename from old.ts",
  "rename to new.ts",
  "--- a/old.ts",
  "+++ b/new.ts",
  "@@ -21,3 +31,4 @@ oldName()",
  " unchanged(oldName)",
  "-oldName()",
  "+longer_oldName()",
  "+oldName()",
  " unchanged()",
  "diff --git a/image.png b/image.png",
  "Binary files a/image.png and b/image.png differ",
  "",
].join("\n");

test("reads only added hunk lines at their destination file and head coordinate", () => {
  expect(addedPatchLines(PATCH)).toEqual([
    { file: "new.ts", line: 32, text: "longer_oldName()" },
    { file: "new.ts", line: 33, text: "oldName()" },
  ]);
  expect(addedPatchLines(PATCH.replace("@@ -21,3 +31,4", "@@ -21,3 +31,5"))).toMatchObject({
    code: "gh.pull_patch_unreadable",
  });
});

test("quoted paths retain embedded and multibyte Git path characters", () => {
  const patch = [
    'diff --git "a/old\\tname.ts" "b/na\\303\\257ve\\tname.ts"',
    '--- "a/old\\tname.ts"',
    '+++ "b/na\\303\\257ve\\tname.ts"',
    "@@ -0,0 +1 @@",
    "+oldName()",
  ].join("\n");
  expect(addedPatchLines(patch)).toEqual([{ file: "naïve\tname.ts", line: 1, text: "oldName()" }]);
});

test("keeps exact added-line coordinates over varied hunk shapes", () => {
  let seed = 77;
  function roll(limit: number): number {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % limit;
  }
  for (let sample = 0; sample < 160; sample += 1) {
    const before = 1 + roll(80);
    const after = 1 + roll(96);
    const groups = 3 + roll(11);
    const body: string[] = [];
    const added: { file: string; line: number; text: string }[] = [];
    let previous = 0;
    let next = 0;
    for (let index = 0; index < groups; index += 1) {
      const deletions = roll(3);
      const insertions = roll(5);
      for (let n = 0; n < deletions; n += 1) body.push("-oldName() removed");
      previous += deletions;
      for (let n = 0; n < insertions; n += 1) {
        const text = index % 2 === 0 ? "oldName() added" : "+++ a literal in source";
        body.push("+" + text);
        added.push({ file: "file.ts", line: after + next, text });
        next += 1;
      }
      body.push(" oldName() in context");
      previous += 1;
      next += 1;
    }
    const patch = [
      "diff --git a/file.ts b/file.ts", "--- a/file.ts", "+++ b/file.ts",
      `@@ -${before},${previous} +${after},${next} @@ oldName() in heading`, ...body,
    ];
    expect(addedPatchLines(patch.join("\n"))).toEqual(added);
    expect(addedPatchLines(patch.slice(0, -1).join("\n"))).toMatchObject({ code: "gh.pull_patch_unreadable" });
  }
});

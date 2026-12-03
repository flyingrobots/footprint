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

import { expect, test } from "bun:test";
import { readLinkedIssues } from "../src/linked-issues.ts";
import { memoryGh } from "./fakes/gh.ts";

test("merges closing and body links by repository and issue number", async () => {
  const repository = { nameWithOwner: "example/footprint", url: "https://github.com/example/footprint" };
  const fake = memoryGh({ repository });
  const reads: string[] = [];
  const gh = {
    ...fake,
    remote: {
      ...fake.remote,
      async pullIssueLinks(number: number) {
        reads.push("pull:" + number);
        if (number === 14) {
          return {
            body: "Closes #12. See Example/Other#7 and https://github.com/example/footprint/issues/12.",
            closing: [{ repository: "example/footprint", number: 12 }],
          };
        }
        return {
          body: "Follow-up to https://github.com/example/other/issues/7. Also see #12.",
          closing: [],
        };
      },
      async linkedIssue(repository: string, number: number) {
        reads.push(repository + "#" + number);
        return repository === "example/footprint"
          ? { state: "open" as const, blockedBy: ["example/footprint#3", "example/other#2"] }
          : { state: "closed" as const };
      },
    },
  };
  const report = await readLinkedIssues(gh, repository, [14, 18, 18]);
  expect(report).toEqual({
    status: "available",
    issues: [
      { repository: "example/footprint", number: 12, state: "open", blockedBy: ["example/footprint#3", "example/other#2"], pullRequests: [14, 18] },
      { repository: "example/other", number: 7, state: "closed", pullRequests: [14, 18] },
    ],
  });
  expect(reads).toEqual(["pull:14", "pull:18", "example/footprint#12", "example/other#7"]);
});

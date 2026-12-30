import { expect, setDefaultTimeout, test } from "bun:test";
import { computeOverlap } from "../src/overlap.ts";
import { renderOverlap } from "../src/render.ts";
import * as bounds from "../src/bound.ts";
import { caption, numberCaptions } from "../src/report-sources.ts";

setDefaultTimeout(0);

const pull = (number: number, files: string[]) => ({ number, title: `Merge train number ${number}`, isDraft: false, files });
const shown = (text: string) => [...text.matchAll(/^- \*\*#(\d+)\*\*/gm)].map(match => Number(match[1]));

test("a comparison survives competing issue lists at 4000 characters (#301)", () => {
  const files = ["SECURITY.md", "docs/api.md", "error-codes.txt", "src/Writer.ts"];
  const overlap = computeOverlap(files, [
    pull(10, files), pull(11, ["SECURITY.md"]), pull(12, ["docs/api.md", "src/Writer.ts"]), pull(13, ["error-codes.txt"]),
  ], { self: 10 });
  const spent = { code: "gh.budget_spent", reason: "the run's budget of 32 remote reads was spent before this read" } as const;
  const md = renderOverlap(overlap, 4000, undefined, {
    status: "partial", issues: Array.from({ length: 38 }, (_, i) => ({
      repository: "o/r", number: 100 + i, pullRequests: [10], state: i < 28 ? "open" : null, blockedBy: [],
      ...(i < 28 ? {} : { unavailable: spent }),
    })),
  }, {
    status: "unavailable", repository: "o/r", terms: Array.from({ length: 116 }, (_, i) => ({
      kind: "path", name: `src/file${i}.ts`, status: "unavailable", candidates: null, issues: [], reason: spent,
    })),
  });
  expect(md).toMatch(/^- \*\*#12\*\*.*`src\/Writer.ts`/m);
  expect(shown(md)).toEqual([12, 11, 13]);
  expect(md.length).toBeLessThanOrEqual(4000);
});

const docs = "docs/guide.md";
const source = "src/Writer.ts";
const comparison = computeOverlap([docs, source], Array.from({ length: 30 }, (_, i) =>
  pull(i + 1, [i >= 27 ? source : docs])));
const ranked = {
  ...comparison,
  overlapping: comparison.overlapping.map(p => p.number === 27 ? {
    ...p, merge: { result: "conflicted", paths: [docs] } as const,
  } : p.number === 30 ? {
    ...p, symbolLevel: { level: "symbol-overlapping", files: [{ path: source, level: "symbol-overlapping", shared: ["write"] }] } as const,
  } : p),
};
const order = [27, 30, 28, 29, ...Array.from({ length: 26 }, (_, i) => i + 1)];

test("every budget retains a growing priority prefix and counts each missing row (#301)", () => {
  let previous = 0;
  for (let budget = 1000; budget <= 9000; budget += 100) {
    const md = renderOverlap(ranked, budget);
    const rows = shown(md);
    const omitted = Number(/(\d+) more pull requests? omitted/.exec(md)?.[1] ?? 0);
    expect(rows.length + omitted).toBe(30);
    expect(rows).toEqual(order.slice(0, rows.length));
    expect(rows.length).toBeGreaterThanOrEqual(previous);
    expect(md.length).toBeLessThanOrEqual(budget);
    if (omitted > 0) expect(md).toContain("other files");
    previous = rows.length;
  }
  expect(previous).toBe(30);
});

test("a tight budget keeps the comparison and uncertainty ahead of stack advice (#301)", () => {
  const overlap = computeOverlap([source], [pull(12, [source])]);
  for (const budget of [600, 550, 500, 400, 350, 250]) {
    const md = renderOverlap(overlap, budget);
    expect(shown(md)).toEqual([12]);
    expect(md).toMatch(/^- \*\*#12\*\*.*`src\/Writer.ts`.*Text merge unavailable\. Symbol overlap undetermined\./m);
    if (budget >= 500) expect(md.split("<details>")[0]).toContain("[!IMPORTANT]");
    expect(md.length).toBeLessThanOrEqual(budget);
  }
});

test("each small budget fits the longest complete prefix including its typed notice (#301)", () => {
  const numbers = [12, 13, 14, 15];
  const overlap = computeOverlap([source], numbers.map(n => pull(n, [source])));
  const rows = numbers.map(n =>
    `- **#${n}** Merge train number ${n} — \`src/Writer.ts\` · Text merge unavailable. Symbol overlap undetermined.`);
  // Enumerate the shortest complete reports independently of the renderer's layout search.
  const prefixes = numbers.map((_, index) => {
    const count = index + 1;
    const left = numbers.length - count;
    const notice = left ? `${left} more pull request${left === 1 ? "" : "s"} omitted (${left} with shared source files).` : "";
    const minimum = ["## Intersecting work", rows.slice(0, count).join("\n"), notice].filter(Boolean).join("\n\n");
    return { count, notice, size: minimum.length };
  });
  for (let budget = 150; budget <= 500; budget++) {
    const expected = prefixes.filter(prefix => prefix.size <= budget).at(-1);
    const md = renderOverlap(overlap, budget);
    expect(shown(md)).toEqual(numbers.slice(0, expected?.count ?? 0));
    for (const row of rows.slice(0, expected?.count ?? 0)) expect(md).toContain(row);
    if (expected?.notice) expect(md).toContain(expected.notice);
    expect(md.length).toBeLessThanOrEqual(budget);
  }
});

test("all complete comparisons survive when they fit without a repeated alert (#301)", () => {
  const overlap = computeOverlap([source], [pull(12, [source]), pull(13, [source])]);
  for (const budget of [300, 350, 400]) {
    const md = renderOverlap(overlap, budget);
    expect(shown(md)).toEqual([12, 13]);
    expect(md.match(/Text merge unavailable\. Symbol overlap undetermined\./g)).toHaveLength(2);
    expect(md.length).toBeLessThanOrEqual(budget);
  }
});

test("a clean text merge exposes shared paths before folded comparisons (#301)", () => {
  for (const path of ["src/audit.ts", `src/${"a/".repeat(100)}audit.ts`]) {
    const overlap = computeOverlap([path], [pull(12, [path])]);
    const clean = { ...overlap, overlapping: overlap.overlapping.map(p => ({ ...p, merge: { result: "clean" } as const })) };
    for (const budget of [1000, 800, 600]) {
      const md = renderOverlap(clean, budget);
      const opening = md.split("<details>")[0] ?? "";
      expect(shown(md)).toEqual([12]);
      expect(md).not.toContain("[!IMPORTANT]");
      if (path.length < 100) expect(opening).toContain(`\`${path}\``);
      else expect(opening.includes(path) || opening.includes("1 shared path")).toBe(true);
      expect(md.length).toBeLessThanOrEqual(budget);
    }
  }
});

test("a roomy comparison still orders conflicts before symbols and source files (#301)", () => {
  expect(shown(renderOverlap(ranked))).toEqual(order);
});

test("unused report space goes to comparisons after the other sections are measured (#301)", () => {
  const limit = 40960;
  const frame = caption("Table", "Changed files.", "Git diff.") + "\n" + "a".repeat(24000);
  const assemble = (part: string) => numberCaptions([frame, part].filter(Boolean).join("\n\n"), true);
  const result = bounds.fitOverlap(limit, budget => renderOverlap(ranked, budget), assemble);
  expect(assemble(result).length).toBeLessThanOrEqual(limit);
  expect(shown(result)).toEqual(order);
  const exact = assemble("x".repeat(9000)).length;
  expect(bounds.fitOverlap(exact, budget => "x".repeat(budget), assemble)).toHaveLength(9000);
});

test("spare room restores the complete secondary path group after source paths (#301)", () => {
  for (const depth of [170, 177, 180]) {
    const docs = Array.from({ length: 9 }, (_, i) => `docs/${"a/".repeat(depth)}${i}.md`);
    const files = [...docs, source];
    const base = computeOverlap(files, [{ ...pull(12, files), title: "Example" }]);
    const overlap = { ...base, overlapping: base.overlapping.map(peer => ({ ...peer, merge: { result: "clean" } as const })) };
    const md = renderOverlap(overlap, 4000);
    const row = md.split("\n").find(line => line.startsWith("- **#12**"));
    expect(row).toContain([source, ...docs].map(path => `\`${path}\``).join(", "));
    expect(md.length).toBeLessThanOrEqual(4000);
  }
});

test("secondary paths cannot displace a later peer's source paths (#301)", () => {
  const other = `docs/${"a/".repeat(1000)}index.md`;
  const second = `src/${"z/".repeat(1000)}next.ts`;
  const overlap = computeOverlap([source, other, second], [pull(12, [source, other]), pull(13, [source, second])]);
  const md = renderOverlap(overlap, 4000);
  expect(shown(md)).toEqual([12, 13]);
  expect(md).toMatch(/^- \*\*#12\*\*.*`src\/Writer.ts` and 1 more file/m);
  expect(md.split("\n").find(line => line.startsWith("- **#13**"))).toContain(second);
  expect(md.length).toBeLessThanOrEqual(4000);
});

test("long secondary paths and title leave room for the PR and source path (#301)", () => {
  const files = [source, ...Array.from({ length: 9 }, (_, i) => `docs/${"a/".repeat(230)}${i}.md`)];
  const md = renderOverlap(computeOverlap(files, [{ ...pull(12, files), title: "A".repeat(250) }]), 4000);
  expect(md).toMatch(/^- \*\*#12\*\*.*`src\/Writer.ts`.*9 more files/m);
  expect(md.length).toBeLessThanOrEqual(4000);
});

test("the comparison row lists every shared source path when space permits (#301)", () => {
  const files = Array.from({ length: 11 }, (_, i) => `src/file-${i}.ts`);
  const md = renderOverlap(computeOverlap(files, [pull(12, files)]));
  const row = md.split("\n").find(line => line.startsWith("- **#12**"));
  for (const path of files) expect(row).toContain(`\`${path}\``);
});

test("compact comparisons use spare space for source paths beyond ten (#301)", () => {
  for (const count of [11, 24, 40]) {
    const files = Array.from({ length: count }, (_, i) => String.fromCharCode(97 + i % 26) + (i < 26 ? "" : "2") + ".ts");
    const peers = Array.from({ length: 17 }, (_, i) => ({
      ...pull(i + 1, i === 0 ? files : ["a.ts"]), title: "A".repeat(250),
    }));
    const md = renderOverlap(computeOverlap(files, peers), 4000);
    expect(shown(md)).toEqual(peers.map(peer => peer.number));
    const row = md.split("\n").find(line => line.startsWith("- **#1**"));
    for (const path of files) expect(row).toContain(`\`${path}\``);
    expect(md.length).toBeLessThanOrEqual(4000);
  }
});

test("a comparison counts excess source paths before losing its row (#301)", () => {
  const files = Array.from({ length: 200 }, (_, i) => `src/${"a".repeat(50)}-${i}.ts`);
  const md = renderOverlap(computeOverlap(files, [pull(12, files)]), 8192);
  expect(shown(md)).toEqual([12]);
  const row = md.split("\n").find(line => line.startsWith("- **#12**")) ?? "";
  expect((row.match(/\.ts`/g)?.length ?? 0) + Number(/(\d+) more files/.exec(row)?.[1])).toBe(200);
});

test("long source paths yield to the comparison before the row is dropped (#301)", () => {
  const files = Array.from({ length: 10 }, (_, i) => `src/${"a/".repeat(450)}${i}.ts`);
  const overlap = computeOverlap(files, [pull(12, files)]);
  for (const budget of [8192, 4000, 2000]) {
    const md = renderOverlap(overlap, budget);
    expect(shown(md)).toEqual([12]);
    const row = md.split("\n").find(line => line.startsWith("- **#12**")) ?? "";
    const paths = [...row.matchAll(/`([^`]+)`/g)].map(match => match[1]);
    expect(paths.length).toBeGreaterThan(0);
    expect(paths).toEqual(files.slice(0, paths.length));
    expect(row).toContain(`and ${files.length - paths.length} more files`);
    expect(md.length).toBeLessThanOrEqual(budget);
  }
});

test("omissions by kind survive when only the notice fits (#301)", () => {
  const notice = "30 more pull requests omitted (1 with text conflicts, 1 with shared symbols, 2 with shared source files, 26 with other files).";
  for (const budget of [200, notice.length + 1, notice.length]) {
    const md = renderOverlap(ranked, budget);
    expect(md).toContain(notice);
    expect(md.length).toBeLessThanOrEqual(budget);
  }
});

test("short secondary paths replace longer omission counts to keep all comparisons (#301)", () => {
  for (const files of [["b.md", source], ["a.md", "b.md"], ["a.md", "b.md", source]]) {
    const peers = Array.from({ length: 35 }, (_, i) => pull(i + 1, files));
    const budget = files.length === 3 ? 4238 : 4000;
    const md = renderOverlap(computeOverlap(files, peers), budget);
    expect(shown(md)).toEqual(peers.map(peer => peer.number));
    for (const row of md.split("\n").filter(line => line.startsWith("- **#"))) {
      for (const path of files) expect(row).toContain(`\`${path}\``);
    }
    expect(md.length).toBeLessThanOrEqual(budget);
  }
});

test("unreadable file lists take precedence over wave counts and repeated alerts (#301)", () => {
  const peers = Array.from({ length: 50 }, (_, i) => pull(i + 1, [source]));
  peers[0] = { ...pull(1, [source]), title: "Merge train number 1" + "X".repeat(20) };
  const complete = renderOverlap(computeOverlap([source], peers), 4000);
  expect(complete).toContain("50 waves.");
  expect(complete).not.toContain("unknown file list");
  expect(shown(complete)).toEqual(peers.slice(0, 37).map(p => p.number));
  for (const count of [1, 2]) {
    const missing = Array.from({ length: count }, (_, i) => ({ ...pull(51 + i, []), files: null }));
    const overlap = computeOverlap([source], [...peers, ...missing]);
    const coverage = count === 1 ? "1 unknown file list." : "2 unknown file lists.";
    for (const budget of [4000, 3970 + 2 + coverage.length, 4020, 4060]) {
      const md = renderOverlap(overlap, budget);
      expect(shown(md)).toEqual(shown(complete));
      expect(md).toContain("13 more pull requests omitted (13 with shared source files).");
      expect(md).toContain(coverage);
      expect(md.length).toBeLessThanOrEqual(budget);
    }
  }
});

test("the compact wave fold identifies proposals concerning only other pull requests (#301)", () => {
  const missing = { ...pull(1, []), files: null };
  for (const others of [[pull(2, [docs])], [pull(2, [docs]), pull(3, [docs])]]) {
    const overlap = computeOverlap([source], [missing, ...others]);
    for (const budget of [400, 8192, 120]) {
      const md = renderOverlap(overlap, budget);
      expect(md.split("<details>")[0]).not.toMatch(/\b\d+ waves?\b/i);
      if (budget >= 400) {
        const count = others.length === 1 ? "1 wave" : "2 waves";
        expect(md).toContain(`<details>\n<summary>See Overlap among other PRs (${count}).</summary>`);
        expect(md).toContain("</details>");
      }
      expect(md.length).toBeLessThanOrEqual(budget);
    }
  }
});

test("stack metadata cannot turn unrelated waves into a subject proposal (#301)", () => {
  const parent = { ...pull(2, [docs]), headBranch: "parent", baseBranch: "main", crossRepository: false };
  const peer = { ...pull(3, [docs]), headBranch: "peer", baseBranch: "main", crossRepository: false };
  const subject = { ...pull(1, [source]), headBranch: "child", baseBranch: "parent", crossRepository: false };
  const missing = { ...subject, files: null };
  const rows = [missing, parent, peer];
  const known = computeOverlap([source], rows, { self: 1 });
  const unknown = computeOverlap([source], rows, { self: 1, stack: null });
  const disjoint = computeOverlap([source], [subject, parent, peer], { self: 1 });
  for (const [overlap, stackNote] of [[known, "⏳ Waits on #2"], [unknown, "Stack order is unconfirmed."]] as const) {
    expect(overlap.waves.map(w => w.pullRequests)).toEqual([[2], [3]]);
    for (const budget of [600, 8192]) {
      const md = renderOverlap(overlap, budget);
      expect(md.split("<details>")[0]).not.toMatch(/\b2 waves\b/);
      expect(md).toContain("<summary>See Overlap among other PRs (2 waves).</summary>");
      expect(md).toContain(stackNote);
      expect(md.length).toBeLessThanOrEqual(budget);
    }
  }
  expect(renderOverlap(disjoint)).toContain("Overlap among other PRs");
});

test("local comparisons survive when the evaluated PR is missing from the wave plan (#301)", () => {
  const rows = [1, 2, 3].map(number => ({
    ...pull(number, [source]), files: number === 1 ? null : [source],
    headBranch: "pr-" + number, baseBranch: number === 1 ? "pr-2" : "main", crossRepository: false,
  }));
  const overlap = computeOverlap([source], rows, { self: 1 });
  expect(overlap.waves.map(wave => wave.pullRequests)).toEqual([[2], [3]]);
  for (const budget of [350, 385, 400, 410]) {
    const md = renderOverlap(overlap, budget);
    expect(shown(md)).toEqual([2, 3]);
    expect(md).toContain("⏳ Waits on #2");
    expect(md).toContain("1 unknown file list.");
    expect(md.length).toBeLessThanOrEqual(budget);
  }
  for (const budget of [600, 8192]) {
    const md = renderOverlap(overlap, budget);
    expect(md).toContain("⏳ Waits on #2");
    expect(md).not.toContain("before applying the file-overlap waves");
    expect(md.split("<details>")[0]).not.toMatch(/\b2 waves\b/);
    expect(md).toContain("See Overlap among other PRs (2 waves)");
    for (const number of [2, 3]) {
      const row = md.split("\n").find(line => line.startsWith(`- **#${number}**`));
      expect(row).toContain("`src/Writer.ts`");
    }
    if (budget === 8192) expect(md).toContain("See the stack order and proposed waves for other PRs");
    expect(md.length).toBeLessThanOrEqual(budget);
  }
});

test("wave scope distinguishes an unidentified subject from a known unplaced one (#301)", () => {
  for (const self of [1, null]) {
    for (const listing of ["readable", "unreadable", "absent"]) {
      for (const shares of [true, false]) {
        const path = shares ? source : docs;
        const first = { ...pull(1, []), files: listing === "readable" ? [self === null ? "elsewhere.ts" : source] : null };
        const peers = [pull(2, [path]), pull(3, [path])];
        const overlap = computeOverlap([source], listing === "absent" ? peers : [first, ...peers], { self, stack: null });
        const involved = shares && (self === null || listing === "readable");
        const md = renderOverlap(overlap, 8192);
        expect(md).toContain(involved ? "See File-overlap waves" : "See Overlap among other PRs");
        const compact = renderOverlap(overlap, 600);
        if (!involved) expect(compact.split("<details>")[0]).not.toMatch(/\b\d+ waves\b/);
        if (shares) expect(shown(compact)).toEqual([2, 3]);
        expect(compact.length).toBeLessThanOrEqual(600);
        expect(overlap.overlapping.map(peer => peer.number)).toEqual(shares ? [2, 3] : []);
      }
    }
  }
});

test("wave evidence qualifies empty comparisons when file lists are missing (#301)", () => {
  const missing = { ...pull(1, []), files: null };
  const peers = [pull(2, [docs]), pull(3, ["other.md"])];
  for (const readable of [peers.slice(0, 1), peers]) {
    const md = renderOverlap(computeOverlap([source], [missing, ...readable]), 8192);
    expect(md).not.toContain("No two open pull requests change the same file.");
    expect(md).toContain("readable file lists");
  }
  expect(renderOverlap(computeOverlap([source], peers))).toContain("No two open pull requests change the same file.");
});

test("compact and roomy overlap summaries qualify zero matches when file lists are unreadable (#301)", () => {
  const missing = { ...pull(1, []), files: null };
  const disjoint = pull(2, [docs]);
  for (const peers of [[missing], [missing, disjoint], [missing, { ...missing, number: 3 }]]) {
    const overlap = computeOverlap([source], peers);
    const summary = overlap.summary;
    for (const budget of [400, 8192]) {
      const md = renderOverlap(overlap, budget);
      expect(md).not.toContain("None of the");
      expect(md).toContain("File overlap is unconfirmed.");
      expect(md).toContain(peers[1]?.files === null
        ? "2 pull requests' files could not be read." : "1 pull request's files could not be read.");
      expect(md.length).toBeLessThanOrEqual(budget);
    }
    expect(overlap.summary).toBe(summary);
  }
  const measured = renderOverlap(computeOverlap([source], [disjoint]), 8192);
  expect(measured).toContain("None of the 1 open pull request touches a file this change touches.");
  expect(measured).not.toContain("unconfirmed");
});

test("a missing file list stays visible even if no comparison could be measured (#301)", () => {
  const missing = computeOverlap([source], [{ ...pull(1, []), files: null }]);
  const disjoint = computeOverlap([source], [pull(1, [docs])]);
  for (const budget of ["1 unknown file list.".length, 120, 400]) {
    const md = renderOverlap(missing, budget);
    expect(md).toContain("1 unknown file list.");
    expect(md).not.toContain("pull requests omitted");
    expect(md.length).toBeLessThanOrEqual(budget);
    expect(renderOverlap(disjoint, budget)).not.toContain("unknown file list");
  }
});

test("a notice-only overlap can still distinguish unknown file lists (#301)", () => {
  const overlap = computeOverlap([source], [pull(1, [source]), { ...pull(2, []), files: null }]);
  const notice = "1 more pull request omitted (1 with shared source files).";
  const coverage = "1 unknown file list.";
  for (const budget of [notice.length + 2 + coverage.length, 110, 123]) {
    const md = renderOverlap(overlap, budget);
    expect(md).toContain(notice);
    expect(md).toContain(coverage);
    expect(md.length).toBeLessThanOrEqual(budget);
  }
  expect(shown(renderOverlap(overlap, 125))).toEqual([1]);
  const roomy = renderOverlap(overlap, 800);
  expect(roomy).toContain("1 wave.");
  expect(roomy).not.toContain("1 waves.");
});

test("compact supplement status survives when comparison codes do not fit (#301)", () => {
  const peers = Array.from({ length: 50 }, (_, i) => pull(i + 1, [source]));
  const overlap = computeOverlap([source], peers);
  for (const budget of [4000, 4010, 4020]) {
    const md = renderOverlap(overlap, budget, undefined, undefined, {
      status: "unavailable", terms: [], reason: { code: "gh.budget_spent", reason: "The remote read budget was spent." },
    });
    expect(shown(md)).toEqual(peers.slice(0, 37).map(peer => peer.number));
    expect(md).toContain("13 more pull requests omitted (13 with shared source files).");
    expect(md).toContain("Issue mentions (unavailable)");
    expect(md).toContain("50 waves.");
    expect(md.length).toBeLessThanOrEqual(budget);
  }
});

test("mixed supplement limits fit individually without displacing comparisons (#301)", () => {
  const peers = Array.from({ length: 50 }, (_, i) => pull(i + 1, [source]));
  const overlap = computeOverlap([source], peers);
  const reason = { code: "gh.budget_spent", reason: "The remote read budget was spent." };
  const linked = { status: "partial", issues: [], unavailablePullRequests: [{ number: 50, reason }] } as const;
  const mentions = { status: "unavailable", terms: [], reason } as const;
  // 37 complete rows and the typed omission notice take 3950 characters.
  for (const [budget, expected] of [
    [4000, ["Issues partial.", "Mentions unavailable.", "50 waves."]],
    [3999, ["Issues partial.", "Mentions unavailable.", "50 waves."]],
    [3989, ["Issues partial.", "Mentions unavailable."]],
    [3973, ["Mentions unavailable."]],
    [3967, ["Issues partial."]],
    [3961, ["50 waves."]],
  ] as const) {
    const md = renderOverlap(overlap, budget, undefined, linked, mentions);
    expect(shown(md)).toEqual(peers.slice(0, 37).map(peer => peer.number));
    expect(md).toContain("13 more pull requests omitted (13 with shared source files).");
    for (const label of expected) expect(md).toContain(label);
    expect(md).not.toMatch(/ +$|\n{3,}/m);
    expect(md.length).toBeLessThanOrEqual(budget);
  }
});

test("a null author makes roles incomplete even with known reviewers (#301)", () => {
  const overlap = computeOverlap([source], [pull(1, [source])]);
  const render = (author: string | null) => renderOverlap(overlap, 800, undefined, undefined, undefined, {
    ownership: { status: "available", base: "a".repeat(40), source: "CODEOWNERS" },
    pulls: [{ number: 1, relations: ["overlapping"], author, requestedReviewers: [{ kind: "account", name: "reviewer" }],
      reviewersTruncated: false, declaredOwners: [] }],
  });
  const incomplete = render(null);
  expect(incomplete).toContain("Roles incomplete");
  expect(incomplete).toContain("author unavailable");
  expect(incomplete.length).toBeLessThanOrEqual(800);
  expect(render("author")).not.toContain("Roles incomplete");
});

test("compact role summaries distinguish truncated reviewer lists at every detail level (#301)", () => {
  const overlap = computeOverlap([source], Array.from({ length: 50 }, (_, i) => pull(i + 1, [source])));
  for (const budget of [4000, 3969, 4054, 6000]) {
    const render = (reviewersTruncated: boolean) => renderOverlap(overlap, budget, undefined, undefined, undefined, {
      ownership: { status: "missing", base: "a".repeat(40) },
      pulls: [{ number: 1, relations: ["overlapping"], author: "author", requestedReviewers: [],
        reviewersTruncated, declaredOwners: [] }],
    });
    const complete = render(false);
    const partial = render(true);
    expect(partial).toContain("Roles incomplete");
    expect(complete).not.toContain("Roles incomplete");
    expect(shown(partial)).toEqual(shown(complete));
    expect(partial.length).toBeLessThanOrEqual(budget);
  }
});

test("compact roles and timeline labels distinguish failed reads from empty results (#301)", () => {
  const overlap = computeOverlap([source], Array.from({ length: 50 }, (_, i) => pull(i + 1, [source])));
  const reason = { code: "gh.budget_spent", reason: "The remote read budget was spent." };
  const md = renderOverlap(overlap, 4000, undefined, undefined, undefined,
    { ownership: { status: "unavailable", base: null, reason }, pulls: [] },
    { evaluatedAt: "2026-12-30T00:00:00Z", pulls: [], unavailable: [{ number: 50, reason }] });
  expect(shown(md)).toHaveLength(37);
  expect(md).toContain("Roles incomplete.");
  expect(md).toContain("Timeline unavailable.");
  expect(md.length).toBeLessThanOrEqual(4000);
});

test("unavailable merged history outranks optional supplement counts (#301)", () => {
  const overlap = computeOverlap([source], Array.from({ length: 50 }, (_, i) => pull(i + 1, [source])));
  const md = renderOverlap(
    overlap, 3973, {
      status: "unavailable", mergeBase: null, targetCommit: null, targetRef: "main",
      targetBranch: null, repository: null, pullRequests: [],
    },
    { status: "partial", issues: [] },
  );
  expect(shown(md)).toHaveLength(37);
  expect(md).toContain("Merged unavailable.");
  expect(md.length).toBeLessThanOrEqual(3973);
});

test("the compact supplement line reports unavailable searches even without a cause (#301)", () => {
  const peers = Array.from({ length: 50 }, (_, i) => pull(i + 1, [source]));
  const md = renderOverlap(computeOverlap([source], peers), 4000, undefined, undefined, { status: "unavailable", terms: [] });
  expect(shown(md)).toEqual(peers.slice(0, 37).map(peer => peer.number));
  expect(md).toContain("13 more pull requests omitted (13 with shared source files).");
  expect(md).toContain("Issue mentions (unavailable). 50 waves.");
  expect(md.length).toBeLessThanOrEqual(4000);
  const tiny = renderOverlap(computeOverlap([source], peers), 150, undefined, undefined, { status: "unavailable", terms: [] });
  expect(tiny).toContain("50 more pull requests omitted (50 with shared source files).");
  expect(tiny).toContain("Issue mentions (unavailable). 50 waves.");
  expect(tiny.length).toBeLessThanOrEqual(150);
});

test("the full alert selects conflicts before lower-numbered unresolved peers (#301)", () => {
  const base = computeOverlap([source], Array.from({ length: 5 }, (_, i) => pull(i + 1, [source])));
  const overlap = { ...base, overlapping: base.overlapping.map(p => p.number === 5
    ? { ...p, merge: { result: "conflicted", paths: [source] } as const } : p) };
  const md = renderOverlap(overlap);
  const alert = md.split("## Intersecting work")[0] ?? "";
  expect([...alert.matchAll(/^> - #(\d+)/gm)].map(match => Number(match[1]))).toEqual([5, 1, 2, 3]);
  expect(shown(md)).toEqual([5, 1, 2, 3, 4]);
});

test("compact reports distinguish unavailable issue searches by cause (#301)", () => {
  const reason = { code: "gh.budget_spent", reason: "The remote read budget was spent." };
  const md = renderOverlap(ranked, 4000, undefined, undefined, { status: "unavailable", terms: [], reason });
  expect(md).toContain(reason.reason);
  expect(shown(md).length).toBeGreaterThan(0);
});

test("a compact title cannot split a value before whole-value redaction (#301)", () => {
  const marker = "whole-value-for-testing-only".repeat(2);
  const title = "a".repeat(80) + marker;
  const overlap = { ...ranked, overlapping: ranked.overlapping.map(p => ({ ...p, title })) };
  const md = renderOverlap(overlap, 4000);
  expect(shown(md).length).toBeGreaterThan(0);
  expect(md.replaceAll(marker, "[withheld]")).not.toContain("whole-value");
});

test("compact reporting retains distinct search and peer failure codes (#301)", () => {
  const terms = ["gh.partial", "gh.budget_spent", "gh.budget_spent"].map((code, index) => ({
    kind: "path" as const, name: "path" + index, status: "unavailable" as const, candidates: null,
    issues: [], reason: { code, reason: "Remote evidence incomplete" },
  }));
  const md = renderOverlap(ranked, 4000, undefined, undefined, { status: "partial", terms });
  expect(md).toContain("gh.partial");
  expect(md.split("gh.budget_spent")).toHaveLength(2);
  expect(md).toContain("merge.not_run");
  expect(md).toContain("symbols.not_analysed");
  expect(md.length).toBeLessThanOrEqual(4000);
});

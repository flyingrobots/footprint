import { expect, setDefaultTimeout, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { mermaidDiagrams } from "./fixtures/mermaid-report.ts";

declare const mermaid: Pick<typeof import("mermaid").default, "initialize" | "parse">;

setDefaultTimeout(0);

test("Mermaid diagrams keep task and branch IDs independent of display text", () => {
  const diagrams = mermaidDiagrams();
  expect(diagrams).toHaveLength(3);
  const timeline = diagrams.find((diagram) => diagram.startsWith("gantt\n"));
  expect(timeline).toContain('end ["東京"] section — #123 :active, pr2,');
  const graphs = diagrams.filter((diagram) => diagram.includes("\ngitGraph\n"));
  expect(graphs).toHaveLength(2);
  expect(graphs.join("\n")).toContain("branch pr-2");
  expect(graphs.join("\n")).not.toContain("feature/");
});

const chrome = process.env.FOOTPRINT_MERMAID_CHROME;
test.skipIf(chrome === undefined)("the GitHub-matched Mermaid parser accepts each emitted diagram and rejects invalid syntax", async () => {
  const { chromium } = await import("playwright-core");
  const bundle = fileURLToPath(new URL("mermaid.js", import.meta.resolve("mermaid")));
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ path: bundle });
    const results = await page.evaluate(async (diagrams) => {
      mermaid.initialize({ startOnLoad: false });
      const reports: string[] = [];
      for (const diagram of diagrams) {
        reports.push((await mermaid.parse(diagram)).diagramType);
      }
      const invalid = await mermaid.parse('gantt\n    broken :', { suppressErrors: true });
      return { reports: reports.sort(), invalid };
    }, mermaidDiagrams()
    );
    expect(results).toEqual({ reports: ["gantt", "gitGraph", "gitGraph"], invalid: false });
  } finally {
    await browser.close();
  }
});

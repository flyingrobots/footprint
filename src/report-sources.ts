type CaptionKind = "Figure" | "Table" | "Listing";

const APPENDIX_OPEN = "\n\n## Appendix. Sources\n\nThe table identifies the evidence behind each numbered item.\n\n" +
  "<details>\n<summary>See the commands and evidence behind the numbered items</summary>\n\n" +
  "| Item | Shows | Computed by |\n| --- | --- | --- |\n";
const APPENDIX_CLOSE = "_Table 0000. Evidence sources by numbered item._\n\n</details>";
const APPENDIX_ROW = "| Table 0000 | Evidence sources by numbered item. | The rendered report's retained captions and their source records. |\n\n";

export const SOURCES_FRAME_BUDGET = APPENDIX_OPEN.length + APPENDIX_CLOSE.length + APPENDIX_ROW.length;

/** Keep a source record beside its caption until the bounded sections have been assembled. */
export function caption(kind: CaptionKind, description: string, method: string): string {
  // The source record reserves at least as much space as its eventual Sources row.
  return `_${kind} 0000. ${description}_\n\u001f | ${kind} 0000 | ${description} | ${method} |`;
}

export function numberCaptions(markdown: string, includeSources = false): string {
  const next: Record<CaptionKind, number> = { Figure: 0, Table: 0, Listing: 0 };
  const sources: string[] = [];
  const body = markdown.replace(
    /^_(Figure|Table|Listing) 0000\. ([^\n]+)_$(?:\n\u001f (\| [^\n]+ \|)$)?/gm,
    (block: string, kind: CaptionKind, description: string, source: string | undefined) => {
      if (includeSources && source === undefined) return block;
      const number = ++next[kind];
      if (includeSources && source !== undefined) sources.push(source.replace(`| ${kind} 0000 |`, `| ${kind} ${number} |`));
      return `_${kind} ${number}. ${description}_`;
    },
  );
  if (sources.length === 0) return body;
  const appendixNumber = `Table ${next.Table + 1}`;
  return body + APPENDIX_OPEN + sources.join("\n") + "\n" +
    APPENDIX_ROW.replace("Table 0000", appendixNumber) +
    APPENDIX_CLOSE.replace("Table 0000", appendixNumber);
}

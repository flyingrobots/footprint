/** Names only. The detector adapter keeps matched values private for output redaction. */
export interface CredentialDetector {
  inPath(path: string): boolean;
  onAddedLine(text: string): readonly string[];
  onHistoricalConfig(text: string): boolean;
}

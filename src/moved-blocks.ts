export interface ChangedBlock {
  readonly path: string;
  readonly lines: readonly string[];
}

export interface MovedBlockFile {
  readonly path: string;
  readonly added: number;
  readonly removed: number;
  readonly sources: readonly string[];
}

export function matchMovedBlocks(_removed: readonly ChangedBlock[], _added: readonly ChangedBlock[]): readonly MovedBlockFile[] {
  return [];
}

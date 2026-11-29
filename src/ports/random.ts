// Randomness, for the unique part of a scratch directory's name. A fake is seeded.
export interface RandomPort {
  /** `bytes` random bytes as lowercase hex. */
  hex(bytes: number): string;
}

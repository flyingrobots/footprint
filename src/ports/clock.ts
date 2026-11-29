// The time, for the Changelog row and for sweeping old scratch directories.
export interface ClockPort {
  /** Milliseconds since the Unix epoch. */
  now(): number;
}

// The variables footprint honours (FOOTPRINT_*, XDG_*). The adapter (flyingrobots/footprint#108)
// is the only reader of the process environment.
export interface EnvironmentPort {
  get(name: string): string | undefined;
}

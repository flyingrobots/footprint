// The files, clock, environment and randomness adapters (flyingrobots/footprint#108).
import type { ClockPort, EnvironmentPort, FilesPort, RandomPort } from "../ports/index.ts";

const notYet = (): never => { throw new Error("not implemented"); };

export function systemFiles(): FilesPort { return { readText: notYet, readBytes: notYet }; }
export function systemClock(): ClockPort { return { now: notYet }; }
export function systemEnvironment(): EnvironmentPort { return { get: notYet }; }
export function systemRandom(): RandomPort { return { hex: notYet }; }

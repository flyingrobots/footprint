// One graft call under one deadline (flyingrobots/footprint#100). `graft struct review` and
// `graft struct exports` used to be awaited with no limit, so a graft that stalled held the whole
// run. The deadline bounds the process and the reading of both its pipes, as the outliner's does
// (flyingrobots/footprint#56): a child that exits while a grandchild still holds a pipe open is
// stopped at the same deadline. Past it the process group is killed (the child and anything it
// started) and the caller states the section unavailable, with this reason. A child that dies of
// a signal before the deadline is reported as killed by that signal, never as a timeout: only the
// deadline footprint itself set may produce a duration (AGENTS.md: never report a figure that was
// not computed).

/** Each `graft struct` call is stopped after this long. Normally one answers in about a second. */
export const GRAFT_TIMEOUT_MS = 60_000;

export type Bounded =
  | { readonly ok: true; readonly code: number; readonly out: string; readonly err: string }
  | { readonly ok: false; readonly kind: "start" | "timeout" | "signal"; readonly reason: string };

export async function runBounded(cmd: readonly string[], cwd: string, timeoutMs: number, label: string, env?: Record<string, string | undefined>, stdoutDecoder?: PipeDecoder, stdin?: string | Blob): Promise<Bounded> {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    // Its own process group, so the deadline can stop the grandchildren too.
    proc = Bun.spawn([...cmd], { cwd, stdout: "pipe", stderr: "pipe", stdin: stdin === undefined ? "ignore" : new Blob([stdin]), detached: true, ...(env === undefined ? {} : { env }) });
  } catch (e) {
    return { ok: false, kind: "start", reason: `${label} could not start: ${e instanceof Error ? e.message : String(e)}` };
  }
  const outReader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
  const errReader = (proc.stderr as ReadableStream<Uint8Array>).getReader();
  const timedOut: Bounded = { ok: false, kind: "timeout", reason: `${label} did not answer within ${timeoutMs} ms and was stopped` };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), timeoutMs); });
  const done = Promise.all([proc.exited, drain(outReader, stdoutDecoder), drain(errReader)]);
  const settled = await Promise.race([done, deadline]);
  clearTimeout(timer);
  if (settled === "timeout") {
    killGroup(proc);
    outReader.cancel().catch(() => {}); errReader.cancel().catch(() => {});
    done.catch(() => {});
    return timedOut;
  }
  const [code, out, err] = settled;
  if (proc.signalCode !== null && proc.signalCode !== undefined) return { ok: false, kind: "signal", reason: killedBy(label, proc.signalCode, err) };
  return { ok: true, code, out, err };
}

/** A child that died of a signal footprint did not send: which signal, and graft's first line. */
export function killedBy(label: string, signal: NodeJS.Signals | number, err: string): string {
  const first = err.trim().split("\n")[0];
  return `${label} was killed by ${signal}${first ? `: ${first}` : ""}`;
}

/** SIGKILL to the child's whole process group, falling back to the child alone. */
export function killGroup(proc: { readonly pid: number; kill(signal?: number | NodeJS.Signals): void }): void {
  try {
    process.kill(-proc.pid, "SIGKILL");
  } catch {
    try { proc.kill("SIGKILL"); } catch { /* already gone */ }
  }
}

/**
 * What draining needs of a stream reader. Bun's process pipes return `node:stream/web` readers,
 * which are not the DOM's `ReadableStreamDefaultReader` to the type checker, so this names only the
 * part that is used.
 */
export interface ByteReader {
  read(): Promise<{ readonly done: false; readonly value: Uint8Array } | { readonly done: true; readonly value?: Uint8Array | undefined }>;
  cancel(): Promise<void>;
}

/** A stream read to its end as text; cancelling the reader ends it early. */
interface PipeDecoder {
  decode(chunk?: Uint8Array, options?: { readonly stream?: boolean }): string;
}

export async function drain(reader: ByteReader, decoder: PipeDecoder = new TextDecoder()): Promise<string> {
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    text += decoder.decode(value, { stream: true });
  }
}

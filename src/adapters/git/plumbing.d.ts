declare module "@git-stunts/plumbing" {
  interface Command {
    readonly command: string;
    readonly args: readonly string[];
    readonly cwd: string;
  }

  interface SessionRunner {
    (command: Command): Promise<unknown>;
    readonly capabilities?: readonly string[];
  }

  interface MergeSession {
    mergeMany(pairs: readonly { readonly ours: string; readonly theirs: string }[]): Promise<unknown>;
    close(): Promise<void>;
  }

  export class ShellRunnerFactory {
    static createPorts(): { readonly sessionRunner: SessionRunner };
  }

  export default class GitPlumbing {
    constructor(options: {
      readonly cwd: string;
      readonly runner: (command: Command) => Promise<unknown>;
      readonly sessionRunner: SessionRunner;
    });
    openMergeTreeSession(options: { readonly attributesFrom: string; readonly timeout: number }): Promise<MergeSession>;
  }
}

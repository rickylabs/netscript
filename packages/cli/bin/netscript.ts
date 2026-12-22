#!/usr/bin/env -S deno run --allow-all
/**
 * Run the public NetScript CLI binary entry.
 *
 * Offline `netscript db check` on Drizzle workspaces executes via a zero-dependency
 * fast path before loading Cliffy or template registries so warm invocations stay
 * well under the 200 ms budget. All bare registry imports live statically inside
 * `run-public-cli.ts` so JSR rewrites them cleanly at publish time.
 */
export async function runNetscriptCli(args: readonly string[] = Deno.args): Promise<void> {
  if (args[0] === 'db' && args[1] === 'check') {
    const fastPathUrl = new URL(
      '../src/kernel/adapters/database/drizzle/db-check-fast-path.ts',
      import.meta.url,
    ).href;
    const { tryRunDbCheckFastPath } = await import(fastPathUrl) as {
      tryRunDbCheckFastPath: (
        args: readonly string[],
        cwd: string,
      ) => Promise<{ readonly handled: boolean; readonly exitCode: number }>;
    };
    const fast = await tryRunDbCheckFastPath(args, Deno.cwd());
    if (fast.handled) {
      Deno.exit(fast.exitCode);
    }
  }

  const publicCliUrl = new URL('../src/public/composition/run-public-cli.ts', import.meta.url).href;
  const { executePublicCliBinary } = await import(publicCliUrl) as {
    executePublicCliBinary: (args: readonly string[], cwd: () => string) => Promise<number>;
  };
  const exitCode = await executePublicCliBinary(args, () => Deno.cwd());
  if (exitCode !== 0) {
    Deno.exit(exitCode);
  }
}

if (import.meta.main) {
  await runNetscriptCli();
}

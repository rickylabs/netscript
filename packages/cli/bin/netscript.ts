#!/usr/bin/env -S deno run --allow-all
import { tryRunDbCheckFastPath } from '../src/kernel/adapters/database/drizzle/db-check-fast-path.ts';

/**
 * Run the public NetScript CLI binary entry.
 *
 * Offline `netscript db check` on Drizzle workspaces executes via a zero-dependency
 * fast path before loading Cliffy or template registries so warm invocations stay
 * well under the 200 ms budget. Loading `run-public-cli.ts` via a runtime URL keeps
 * Deno from building the full CLI module graph on the `db check` fast path while
 * all bare registry imports remain static inside `run-public-cli.ts` for JSR.
 */
export async function runNetscriptCli(args: readonly string[] = Deno.args): Promise<void> {
  if (args[0] === 'db' && args[1] === 'check') {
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

/**
 * Default staged `deno check --unstable-kv` runner for transactional replace-sets (L12).
 *
 * Uses a scratch copy of the consumer `deno.lock` when present (or `--no-lock` when absent)
 * with `--vendor=false` and `--node-modules-dir=none` so staged validation never mutates the
 * project's lockfile or creates `vendor/`/`node_modules/`.
 *
 * @module
 */

import { join } from '@std/path';
import { readConsumerInspectionLock } from '../../../../kernel/adapters/runtime/process/frozen-plugin-inspection.ts';
import type { ProcessPort } from '../../../../kernel/ports/process-port.ts';
import type {
  ReplaceSetCheckInput,
  ReplaceSetCheckResult,
  ReplaceSetCheckRunner,
} from './contracts.ts';

const DEFAULT_CHECK_TIMEOUT_MS = 60_000;
const CHILD_ENV = { NO_COLOR: '1' } as const;

/** Build the default `deno check --unstable-kv` runner using a scratch lock copy. */
export function createDefaultReplaceSetCheckRunner(process: ProcessPort): ReplaceSetCheckRunner {
  return async (input: ReplaceSetCheckInput): Promise<ReplaceSetCheckResult> => {
    const deno = input.denoCommand ?? Deno.execPath();
    const lock = await readConsumerInspectionLock(input.projectRoot);
    const scratchDir = lock.status === 'present'
      ? await Deno.makeTempDir({ prefix: 'netscript-replace-set-lock-' })
      : undefined;
    try {
      const lockFlags: string[] = [];
      if (lock.status === 'present' && scratchDir) {
        const scratchLock = join(scratchDir, 'deno.lock');
        await Deno.writeFile(scratchLock, lock.bytes, { createNew: true });
        lockFlags.push(`--lock=${scratchLock}`);
      } else {
        lockFlags.push('--no-lock');
      }
      const configFlags = input.configPath ? ['--config', input.configPath] : ['--no-config'];
      const result = await process.exec(
        deno,
        [
          'check',
          '--unstable-kv',
          ...lockFlags,
          '--node-modules-dir=none',
          '--vendor=false',
          ...configFlags,
          input.checkFilePath,
        ],
        {
          cwd: input.projectRoot,
          env: CHILD_ENV,
          timeoutMs: DEFAULT_CHECK_TIMEOUT_MS,
        },
      );
      if (result.code === 0 && !result.timedOut) {
        return { ok: true };
      }
      const diagnostic = result.timedOut
        ? `deno check timed out after ${DEFAULT_CHECK_TIMEOUT_MS} ms.`
        : (result.stderr.trim() || result.stdout.trim() || `deno check exited ${result.code}.`);
      return {
        ok: false,
        exitCode: result.timedOut ? 124 : result.code,
        diagnostic,
        stderr: result.stderr,
        stdout: result.stdout,
      };
    } finally {
      if (scratchDir) {
        await Deno.remove(scratchDir, { recursive: true }).catch(() => undefined);
      }
    }
  };
}

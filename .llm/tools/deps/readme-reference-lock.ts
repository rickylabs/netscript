import { join } from '@std/path';
import {
  prepareReadmeFixture,
  README_REFERENCE_LOCK,
} from '../../../packages/cli/e2e/src/application/gates/scaffold/verify-clean-clone-readme.ts';

/** Recreate the scaffold with its real package overrides. Only an explicit refresh writes a lock. */
export async function checkReadmeReferenceLock(
  repoRoot: string,
  mode: 'check' | 'refresh' = 'check',
): Promise<boolean> {
  // Maintainer init discovers local package sources from the destination's ancestors.
  const dir = join(repoRoot, '.llm', 'tmp');
  await Deno.mkdir(dir, { recursive: true });
  const scratch = await Deno.makeTempDir({ dir, prefix: 'readme-reference-' });
  try {
    const { projectRoot, entrypoints } = await prepareReadmeFixture(repoRoot, scratch);
    const reference = join(repoRoot, README_REFERENCE_LOCK);
    const lock = join(projectRoot, 'deno.lock');
    if (mode === 'check') await Deno.copyFile(reference, lock);
    // Only verify resolution here. The clean clone gate installs the actual node_modules tree.
    const status = await new Deno.Command(Deno.execPath(), {
      cwd: projectRoot,
      args: [
        'install',
        '--lock=deno.lock',
        mode === 'check' ? '--frozen' : '--frozen=false',
        '--lockfile-only',
        '--entrypoint',
        ...entrypoints,
      ],
      stdin: 'null',
      stdout: 'inherit',
      stderr: 'inherit',
    }).spawn().status;
    if (!status.success) {
      console.error('README fixture lock failed. Refresh with deno task deps:refresh:readme-lock');
      return false;
    }
    if (mode === 'refresh') await Deno.copyFile(lock, reference);
    return true;
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
}

if (import.meta.main) {
  const refresh = Deno.args.length === 1 && Deno.args[0] === '--refresh';
  if (Deno.args.length && !refresh) {
    console.error('Usage: readme-reference-lock.ts [--refresh]');
    Deno.exit(2);
  }
  if (!await checkReadmeReferenceLock(Deno.cwd(), refresh ? 'refresh' : 'check')) Deno.exit(1);
}

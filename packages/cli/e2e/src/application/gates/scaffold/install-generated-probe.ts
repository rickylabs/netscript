import { join } from '@std/path';

/** Reconcile a workspace mutation, or require an exact match for a frozen reference project. */
export async function installGeneratedProbe(
  projectRoot: string,
  entrypoints: readonly string[] | 'workspace',
  mode: 'reconcile' | 'frozen' = 'reconcile',
): Promise<void> {
  const lock = join(projectRoot, 'deno.lock');
  // Mutation may extend the installed graph, but must never start from an unlocked graph.
  await Deno.stat(lock);
  const result = await new Deno.Command(Deno.execPath(), {
    args: [
      'install',
      '--config',
      join(projectRoot, 'deno.json'),
      '--lock',
      lock,
      mode === 'frozen' ? '--frozen' : '--frozen=false',
      ...(entrypoints === 'workspace' ? [] : ['--entrypoint', ...entrypoints]),
    ],
    cwd: projectRoot,
    stdout: 'inherit',
    stderr: 'inherit',
  }).output();
  if (!result.success) throw new Error(`Generated probe install failed: ${result.code}`);
}

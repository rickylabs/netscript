import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checked } from './evidence.ts';

// Recreate only tracked fixture files. Ignored node_modules must never supply probe code.
export const fixtures: URL = new URL('./fixtures/', import.meta.url);
export async function inFixture<T>(work: (cwd: string) => T | Promise<T>): Promise<T> {
  const root = fileURLToPath(fixtures);
  const dir = await Deno.makeTempDir({ prefix: 'w0-fixture-' });
  try {
    const names = checked('git', ['ls-files', '-z', '--', '.'], root).split('\0');
    for (const name of names) {
      if (!name) continue;
      const src = join(root, name), dest = join(dir, name);
      if (!Deno.lstatSync(src).isFile || name.split('/').includes('node_modules')) {
        throw new Error('unexpected fixture input');
      }
      Deno.mkdirSync(dirname(dest), { recursive: true });
      Deno.copyFileSync(src, dest);
    }
    return await work(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}
export async function probe(entry: string, args: string[] = []): Promise<void> {
  const child = await inFixture((cwd) =>
    new Deno.Command(Deno.execPath(), {
      cwd,
      args: ['run', '--quiet', '--frozen', '-A', entry, ...args],
      stdout: 'inherit',
      stderr: 'inherit',
    }).spawn().status
  );
  if (!child.success) throw new Error(`${entry} failed (exit ${child.code})`);
}

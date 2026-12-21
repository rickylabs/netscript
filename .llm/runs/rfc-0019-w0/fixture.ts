import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sealedSources } from './commands.ts';
import { checked } from './evidence.ts';

// Native Turso and browser build dependencies need executable temporary storage.
export function executableTemp(): void {
  if (Deno.build.os !== 'linux') return;
  const file = Deno.makeTempFileSync({ prefix: 'w0-exec-' });
  try {
    Deno.writeTextFileSync(file, '#!/bin/sh\nexit 0\n');
    Deno.chmodSync(file, 0o700);
    if (!new Deno.Command(file).outputSync().success) throw new Error('execution failed');
  } catch (cause) {
    throw new Error('Set TMPDIR to an executable mount for the W0 native dependencies.', { cause });
  } finally {
    Deno.removeSync(file);
  }
}

// Recreate only tracked fixture files. Ignored node_modules must never supply probe code.
export const fixtures: URL = new URL('./fixtures/', import.meta.url);
export async function inFixture<T>(work: (cwd: string) => T | Promise<T>): Promise<T> {
  const root = fileURLToPath(fixtures);
  const dir = await Deno.makeTempDir({ prefix: 'w0-fixture-' });
  try {
    const cwd = join(dir, 'fixtures');
    const names = checked('git', ['--no-replace-objects', 'ls-files', '-z', '--', '.'], root).split(
      '\0',
    );
    for (const name of names) {
      if (!name) continue;
      const src = join(root, name), dest = join(cwd, name);
      if (!Deno.lstatSync(src).isFile || name.split('/').includes('node_modules')) {
        throw new Error('unexpected fixture input');
      }
      Deno.mkdirSync(dirname(dest), { recursive: true });
      Deno.copyFileSync(src, dest);
    }
    for (const name of sealedSources) {
      const path = join('reruns', name);
      const src = join(root, '..', path), dest = join(dir, path);
      if (!Deno.lstatSync(src).isFile) throw new Error('unexpected sealed input');
      Deno.mkdirSync(dirname(dest), { recursive: true });
      Deno.copyFileSync(src, dest);
    }
    return await work(cwd);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}
export async function probe(
  entry: string,
  args: string[] = [],
  validate?: (stdout: string) => unknown,
): Promise<void> {
  const offline =
    ['effect/parity.ts', 'upstreams/transactions.ts', 'scoped/probe.ts', 'scoped/parity.ts']
        .includes(entry)
      ? ['--cached-only', '--node-modules-dir=none']
      : [];
  const child = await inFixture((cwd) =>
    new Deno.Command(Deno.execPath(), {
      cwd,
      args: [
        'run',
        '--quiet',
        '--config',
        'deno.json',
        '--frozen',
        ...entry === 'dto-browser/build.ts' ? ['--unstable-no-legacy-abort'] : [],
        ...offline,
        '-A',
        entry,
        ...args,
      ],
      stdout: validate ? 'piped' : 'inherit',
      stderr: 'inherit',
    }).output()
  );
  if (!child.success) throw new Error(`${entry} failed (exit ${child.code})`);
  if (validate) {
    const stdout = new TextDecoder().decode(child.stdout).trim();
    validate(stdout);
    console.log(stdout);
  }
}

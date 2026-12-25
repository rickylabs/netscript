/** Run the production Fresh island gate in a disposable copy of the W0 fixture. */
import { strict as assert } from 'node:assert';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitDto } from '../src/control-plane/emit-dto.ts';

interface IslandReport {
  readonly variant: string;
  readonly exit: number;
  readonly hydrated: boolean;
  readonly validation: string[];
  readonly forbidden: string[];
  readonly gzip: number;
  readonly manifest: Record<
    string,
    { file: string; imports?: string[]; dynamicImports?: string[] }
  >;
  readonly graph: Record<string, string[]>;
  readonly chunks: Record<string, number>;
}

interface DtoProbeOutput {
  readonly browser: string;
  readonly control: IslandReport;
  readonly derived: IslandReport;
  readonly selected: IslandReport;
  readonly delta: number;
}

// Native browser build dependencies need executable temporary storage.
function executableTemp(): void {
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

function checkedGit(args: readonly string[], cwd: string): string {
  const out = new Deno.Command('git', { args: [...args], cwd }).outputSync();
  if (!out.success) {
    throw new Error(new TextDecoder().decode(out.stderr) || `git ${args.join(' ')} failed`);
  }
  return new TextDecoder().decode(out.stdout);
}

// Recreate only tracked fixture files. Ignored node_modules must never supply probe code.
async function inFixture<T>(
  fixtureRoot: string,
  work: (cwd: string) => T | Promise<T>,
): Promise<T> {
  const dir = await Deno.makeTempDir({ prefix: 'w0-fixture-' });
  try {
    const cwd = join(dir, 'fixtures');
    const names = checkedGit(['--no-replace-objects', 'ls-files', '-z', '--', '.'], fixtureRoot)
      .split('\0');
    for (const name of names) {
      if (!name) continue;
      const src = join(fixtureRoot, name);
      const dest = join(cwd, name);
      if (!Deno.lstatSync(src).isFile || name.split('/').includes('node_modules')) {
        throw new Error('unexpected fixture input');
      }
      Deno.mkdirSync(dirname(dest), { recursive: true });
      Deno.copyFileSync(src, dest);
    }
    return await work(cwd);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

function island(report: IslandReport): boolean {
  assert.equal(report.exit, 0);
  assert.equal(report.hydrated, true);
  assert.deepEqual(report.validation, ['invalid', 'valid', 'valid', 'invalid']);
  const files = new Set<string>();
  let size = 0;
  let blocked = false;
  function visit(key: string): void {
    const row = report.manifest[key];
    assert(row && row.file.endsWith('.js'), key);
    if (files.has(row.file)) return;
    files.add(row.file);
    const n = report.chunks[row.file];
    assert(Number.isSafeInteger(n) && n > 0);
    size += n;
    const names = report.graph[row.file];
    assert(Array.isArray(names) && names.length);
    for (const name of names) {
      assert(typeof name === 'string' && name.length > 0);
      if (/node:|server|drizzle|policy|postgres|mysql|sql(?:ite)?\b|browser-external/i.test(name)) {
        blocked = true;
      }
    }
    for (const child of [...row.imports ?? [], ...row.dynamicImports ?? []]) visit(child);
  }
  visit('Form.tsx');
  assert.equal(size, report.gzip);
  assert.equal(files.size, Object.keys(report.chunks).length);
  assert(Array.isArray(report.forbidden));
  return !blocked && !report.forbidden.length;
}

function dto(stdout: string): string {
  const { browser, control, derived, selected, delta } = JSON.parse(stdout) as DtoProbeOutput;
  assert(/^\d+\.\d+\./.test(browser));
  assert.equal(control.variant, 'control');
  assert(island(control));
  assert.equal(derived.variant, 'derived');
  const raw = island(derived) && derived.gzip - control.gzip <= 15360;
  assert(island(selected));
  assert.equal(delta, selected.gzip - control.gzip);
  assert(delta <= 15360);
  if (raw) assert.deepEqual(selected, derived);
  else assert.equal(selected.variant, 'emitted');
  return selected.variant;
}

const root = Deno.realPathSync(fileURLToPath(new URL('../../../', import.meta.url)));
const w0 = 'packages/database-drizzle/tests/fixtures/w0';
const inputs = [
  'deno.json',
  'deno.lock',
  'packages/fresh-runtime/deno.json',
  ...[
    'build-island.ts',
    'fixtures/deno.json',
    'fixtures/deno.lock',
    ...['build.ts', 'derived.ts', 'pure.ts', 'Form.tsx', 'routes/index.ts'].map((f) =>
      'fixtures/dto-browser/' + f
    ),
  ].map((f) => w0 + '/' + f),
];
for (const path of inputs) assert(Deno.lstatSync(join(root, path)).isFile, path);
const tracked = new Deno.Command('git', {
  args: ['--no-replace-objects', 'ls-files', '--error-unmatch', '--', ...inputs],
  cwd: root,
}).outputSync();
assert(tracked.success, 'Missing tracked browser inputs.');
const runtime = Deno.realPathSync(join(root, 'packages/fresh-runtime'));
const builder = Deno.realPathSync(join(root, w0, 'build-island.ts'));
const fixtureRoot = Deno.realPathSync(join(root, w0, 'fixtures'));
executableTemp();
await inFixture(fixtureRoot, async (cwd) => {
  const file = join(cwd, 'dto-browser/build.ts');
  const original = await Deno.readTextFile(file);
  const sample = [
    '      await Deno.writeTextFile(',
    '        join(cwd, "emitted.ts"),',
    "        `import {z} from 'zod';export const schema=z.object({name:z.string().min(${minLength}).max(${maxLength})});`,",
    '      );',
  ].join('\n');
  assert.equal(original.split(sample).length, 2, 'W0 browser fixture changed.');
  const emitted = emitDto('schema', { name: { kind: 'string', min: 2, max: 12 } });
  const replacement = [
    'const emitted = ' + JSON.stringify(emitted) + ';',
    'const dest = join(cwd, "emitted.ts");',
    'await Deno.writeTextFile(dest, emitted);',
    'assert.equal(await Deno.readTextFile(dest), emitted);',
  ].join('\n');
  await Deno.writeTextFile(file, original.replace(sample, () => replacement));
  const child = await new Deno.Command(Deno.execPath(), {
    cwd,
    args: [
      'run',
      '--quiet',
      '--config',
      'deno.json',
      '--frozen',
      '--cached-only',
      '--unstable-no-legacy-abort',
      '-A',
      'dto-browser/build.ts',
      runtime,
      builder,
    ],
    stderr: 'inherit',
  }).output();
  assert(child.success, 'Production browser probe failed.');
  const result = new TextDecoder().decode(child.stdout);
  assert.equal(dto(result), 'emitted', 'Expected the W2 emitter to run.');
  await Deno.stdout.write(child.stdout);
});

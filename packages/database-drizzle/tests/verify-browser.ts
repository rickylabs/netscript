/** Run the production Fresh island gate in a disposable copy of the W0 fixture. */
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executableTemp, inFixture } from '../../../.llm/runs/rfc-0019-w0/fixture.ts';
import { dto } from '../../../.llm/runs/rfc-0019-w0/thresholds.ts';
import { emitDto } from '../src/control-plane/emit-dto.ts';

const root = Deno.realPathSync(fileURLToPath(new URL('../../../', import.meta.url)));
const w0 = '.llm/runs/rfc-0019-w0';
const inputs = [
  'deno.json',
  'deno.lock',
  'packages/fresh-runtime/deno.json',
  ...[
    'build-island.ts',
    'fixture.ts',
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
executableTemp();
await inFixture(async (cwd) => {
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

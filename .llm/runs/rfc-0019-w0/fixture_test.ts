// Root shards discover this bridge. Run every nested test with the fixture's
// actual import map, compiler and frozen lock, including the sealed prototypes.
import { strict as assert } from 'node:assert';
import { dir } from './evidence.ts';
import { git } from './provenance.ts';

Deno.test('all archived driver tests pass under the isolated Drizzle fixture configuration', async () => {
  const modules = git(
    'ls-files',
    '-z',
    '--',
    dir + '/fixtures/',
    dir + '/reruns/',
  )
    .split('\0').filter((path) => /\/(?:test|[^/]+[._]test)\.[cm]?[jt]sx?$/.test(path));
  assert(modules.length >= 8, 'missing W0 driver tests');
  const child = await new Deno.Command(Deno.execPath(), {
    args: [
      'test',
      '--config',
      dir + '/fixtures/deno.json',
      '--frozen',
      '--node-modules-dir=none',
      '--allow-all',
      '--reporter=junit',
      ...modules,
    ],
  }).output();
  const report = new TextDecoder().decode(child.stdout);
  assert.equal(child.code, 0, new TextDecoder().decode(child.stderr) + report);
  // Deno can exit zero after filtering individual modules. Require each file
  // to register tests and reject any ignored, failed or unreported case.
  const suites = [...report.matchAll(
    /<testsuite name="\.\/([^"]+)" tests="([1-9]\d*)" disabled="0" errors="0" failures="0">/g,
  )];
  assert.deepEqual(suites.map((row) => row[1]).sort(), modules.sort());
  assert(suites.reduce((sum, row) => sum + Number(row[2]), 0) >= 27);
});

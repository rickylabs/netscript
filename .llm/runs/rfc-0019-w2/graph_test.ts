// The W0 receipt pins graph_test.ts, including its pre-Drizzle workspace assumption.
// Run that exact suite in its original inventory and exercise today's inventory separately.
import { strict as assert } from 'node:assert';
import { join, resolve } from 'node:path';
import { dir, hashFile, sha } from '../rfc-0019-w0/evidence.ts';
import { project } from '../rfc-0019-w0/graph.ts';
import { cover, inventory, publicPaths } from '../rfc-0019-w0/inventory.ts';
import { raw } from '../rfc-0019-w0/verify-receipt.ts';

const core = '@netscript/database-drizzle';
const candidates = [
  core,
  ...['postgres', 'mysql', 'mssql', 'turso', 'sqlite'].map((d) => core + '-' + d),
];

Deno.test('all five sealed W0 graph tests run against the captured 48-member surface', async () => {
  const key = '48733c8531c5611d60513eaee41349df1039ae5ae1e3c0be851ef4997c16005c';
  const receipt = Deno.readTextFileSync(join(dir, 'reruns', key + '.json'));
  assert.equal(sha(receipt), key);
  const { inputs, commands } = JSON.parse(receipt);
  const suite = dir + '/graph_test.ts';
  for (const file of [suite, dir + '/graph.ts', dir + '/inventory.ts']) {
    assert.equal(hashFile(file), inputs[file]);
  }
  const capture = raw(commands.graph);
  assert.equal(capture.exit, 0);
  const { currentOrder, paths, projected }: {
    currentOrder: string[];
    paths: string[];
    projected: string[];
  } = JSON.parse(capture.stdout);
  assert.equal(currentOrder.length, 48);
  assert.equal(paths.length, 423);
  assert.deepEqual(projected, candidates);

  // inventory() checks manifest exports and file existence. No package code is executed.
  const cwd = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(join(cwd, 'deno.json'), JSON.stringify({ workspace: ['members/*'] }));
    for (const [index, name] of currentOrder.entries()) {
      const folder = join(cwd, 'members', String(index));
      Deno.mkdirSync(folder, { recursive: true });
      const exports = Object.fromEntries(
        paths
          .filter((path) => path === name || path.startsWith(name + '/'))
          .map((path) => ['.' + path.slice(name.length), './mod.ts']),
      );
      Deno.writeTextFileSync(join(folder, 'deno.json'), JSON.stringify({ name, exports }));
      Deno.writeTextFileSync(join(folder, 'mod.ts'), 'export {};');
    }
    cover(inventory(cwd), paths);
    const result = await new Deno.Command(Deno.execPath(), {
      cwd,
      args: [
        'test',
        '--no-config',
        '--lock=' + resolve('deno.lock'),
        '--frozen',
        '--allow-read',
        '--allow-write',
        '--reporter=junit',
        resolve(suite),
      ],
    }).output();
    const report = new TextDecoder().decode(result.stdout);
    assert.equal(result.code, 0, new TextDecoder().decode(result.stderr) + report);
    assert.match(
      report,
      /<testsuite name="[^"]*graph_test\.ts" tests="5" disabled="0" errors="0" failures="0">/,
    );
  } finally {
    Deno.removeSync(cwd, { recursive: true });
  }
});

function checkProjection(names: string[], missing: string[]) {
  const edges = Object.fromEntries(names.map((name) => [name, []]));
  const before = structuredClone(edges);
  const candidate = project(edges);
  assert.deepEqual(edges, before);
  assert.deepEqual(project(edges), candidate);
  assert.deepEqual(candidate.projected, missing);
  assert.deepEqual(candidate.candidateOrder.toSorted(), [...names, ...missing].sort());
}

Deno.test('live projection adds exactly the missing Drizzle members without mutating the graph', () => {
  const members = inventory();
  const paths = publicPaths(members);
  for (const suffix of ['', '/dto', '/hooks', '/telemetry', '/migrations', '/control-plane']) {
    assert(paths.includes(core + suffix), core + suffix);
  }
  const names = members.map((m) => m.name);
  checkProjection(names, candidates.filter((name) => !names.includes(name)));
  const baseline = names.filter((name) => !candidates.includes(name));
  for (let i = 0; i <= candidates.length; i++) {
    checkProjection([...baseline, ...candidates.slice(0, i)], candidates.slice(i));
  }
});

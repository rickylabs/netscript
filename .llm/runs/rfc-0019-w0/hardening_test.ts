import {
  ancestor,
  checkHistory,
  dependencies,
  evaluated,
  git,
  historical,
  tree,
} from './provenance.ts';
import { strict as assert } from 'node:assert';
import { checked, dir, pinnedMain, run, sha } from './evidence.ts';
import { guarded } from './baseline.ts';
import { audit, published } from './graph.ts';
import * as gate from './verify-receipt.ts';
import * as check from './thresholds.ts';

function temporary(test: (root: string) => void) {
  const root = Deno.makeTempDirSync();
  try {
    test(root);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
}
Deno.test('capture refuses dirty root, staged package and untracked docs', () => {
  temporary((root) => {
    const git = (...args: string[]) => checked('git', args, root);
    git('init', '-q');
    Deno.mkdirSync(root + '/packages');
    Deno.writeTextFileSync(root + '/packages/app.ts', 'export {};');
    Deno.writeTextFileSync(
      root + '/deno.json',
      JSON.stringify({ tasks: { 'docs:links': 'deno --version' } }),
    );
    git('add', '.');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      'fixture',
    );
    for (const path of ['deno.json', 'packages/app.ts', 'docs.md']) {
      Deno.writeTextFileSync(root + '/' + path, '\n', { append: true });
      if (path.startsWith('packages')) git('add', path);
      const result = run('deno', [
        'run',
        '--no-config',
        '-A',
        Deno.cwd() + '/' + dir + '/capture.ts',
        'docs',
      ], root);
      assert.notEqual(result.exit, 0, path);
      assert.match(result.stderr, /dirty/);
      if (path === 'docs.md') Deno.removeSync(root + '/' + path);
      else git('restore', '--staged', '--worktree', path);
    }
  });
});
Deno.test('untrusted evaluated revision outside selected command set is refused', () => {
  const r = JSON.parse(Deno.readTextFileSync(dir + '/verification-receipt.json'));
  r.evaluated['deadbeef'.repeat(5)] = r.base;
  assert.throws(() => gate.verify(JSON.stringify(r)));
});
Deno.test('graph rejects resolution errors, missing modules and mismatching resolved versions', () => {
  const pin = '0.1.0-alpha.1';
  const members = ['cli', 'mcp'].map((x) => ({
    name: '@netscript/' + x,
    path: '',
    exports: { '.': './mod.ts' },
  }));
  const url = (x: string) => 'https://jsr.io/' + x + '/' + pin + '/mod.ts';
  const deps = members.map(({ name }) => ({
    specifier: 'jsr:' + name + '@' + pin,
    code: { specifier: url(name) },
  }));
  for (const side of ['code', 'type']) {
    for (
      const target of [{ error: 'resolution failed' }, {
        specifier: url(members[1].name).replace(pin, '0.1.0-alpha.2'),
      }, { specifier: url(members[1].name) + 'x' }]
    ) {
      const graph = {
        modules: [{ specifier: 'file:///candidate.ts', dependencies: deps }, {
          specifier: url(members[0].name),
          dependencies: [{ ...deps[1], [side]: target }],
        }, { specifier: url(members[1].name) }],
      };
      assert.throws(() => audit(graph, pin));
      assert.throws(() => published(graph, pin, members));
    }
  }
});
Deno.test('PG18 guarded blocks reject incomparable metadata and unsupported raw summaries', () => {
  temporary((root) => {
    function save(value: unknown) {
      const text = JSON.stringify(value), hash = sha(text);
      Deno.writeTextFileSync(root + '/' + hash, text);
      return hash;
    }
    const controls = {
      workload: save('workload'),
      dataset: save('data'),
      clients: 64,
      engine: 'postgres18',
      postgresMajor: 18,
      vcpu: 1,
      mode: 'guarded',
      window: 'full',
      steadyRps: 50,
      warmupSeconds: 60,
      warmupWindows: 4,
      policy: { rls: true, hooks: true, otel: 'sanitized', cache: 'warm', views: true },
      appImage: 'sha256:' + sha('app'),
      pgImage: 'sha256:' + sha('postgres'),
    };
    const verify = (
      patch: Record<string, unknown> = {},
      rawPatch: Record<string, unknown> = {},
    ) => {
      const runs = Array.from({ length: 5 }, (_, i) => {
        const trial = {
          ...controls,
          id: 'trial-' + i,
          revision: pinnedMain,
          argv: ['bench', 'guarded'],
          warmupDriftPct: 1,
          ceiling: 80,
          steadyP99Ms: 8,
          peakRssBytes: 1000,
          dropped: 0,
          errors: 0,
          exit: 0,
          conformance: true,
        };
        const raw = save({ ...trial, ...(i ? {} : rawPatch) });
        return save({ ...trial, raw, ...(i ? {} : patch) });
      });
      guarded(root, save({ ...controls, baseline: pinnedMain, runs }));
    };
    verify();
    for (
      const p of [
        { window: 'selected' },
        { warmupWindows: 0 },
        { warmupDriftPct: null },
        { warmupSeconds: 1 },
        { postgresMajor: 17 },
        { policy: { ...controls.policy, rls: false } },
        { pgImage: controls.appImage },
        { appImage: 'sha256:' + sha('other') },
      ]
    ) assert.throws(() => verify(p, p));
    for (
      const key of [
        'dropped',
        'errors',
        'ceiling',
        'steadyP99Ms',
        'peakRssBytes',
        'warmupDriftPct',
        'policy',
        'id',
        'clients',
      ]
    ) assert.throws(() => verify({}, { [key]: 99 }));
  });
});
Deno.test('supplementary file drift cannot enter a rerun unnoticed', () => {
  const original = JSON.parse(
    Deno.readTextFileSync(
      dir + '/reruns/' + Deno.readTextFileSync(dir + '/current.sha256').trim() + '.json',
    ),
  );
  const u = JSON.parse(gate.raw(original.commands.upstreams).stdout);
  check.upstreams(JSON.stringify(u), u.head, u.tree, undefined, u.main);
  u.archive.files['runs/2026-12-16-netscript-nestjs-profile/REPORT.md'] = sha('drift');
  assert.throws(() => check.upstreams(JSON.stringify(u), u.head, u.tree));
});

Deno.test('real Git ancestry and tree bindings reject invented, reversed and stale observations', () => {
  const head = git('rev-parse', 'HEAD');
  checkHistory(head);
  evaluated(head, tree(head), head);
  assert.throws(() => evaluated(head, tree(historical), head));
  assert.throws(() => evaluated('deadbeef'.repeat(5), tree(head), head));
  assert.throws(() => ancestor(head, historical));
  assert.throws(() => evaluated(historical, tree(historical), head));
  const snapshot = { workspace: sha('packages'), fixture: sha('dto') };
  assert.notEqual(dependencies('graph', snapshot), dependencies('docs', snapshot));
  for (const key of Object.keys(snapshot)) {
    assert.notEqual(
      dependencies('dto', snapshot),
      dependencies('dto', { ...snapshot, [key]: sha('change') }),
    );
  }
});

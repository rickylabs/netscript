import { strict as assert } from 'node:assert';
import { dir, hashFile, sha } from './evidence.ts';
import { ancestor, committed, dependencies, git, historical, previous } from './provenance.ts';
import { raw, verify } from './verify-receipt.ts';
import * as check from './thresholds.ts';
const text = Deno.readTextFileSync(
  dir + '/reruns/' + Deno.readTextFileSync(dir + '/current.sha256').trim() + '.json',
);
const receipt = JSON.parse(text);
const output = (id: string) => raw(receipt.commands[id]).stdout;
// The archived full capture supplies the original DTO and MSSQL negative controls.
const archived = JSON.parse(Deno.readTextFileSync(dir + '/reruns/' + previous + '.json'));
const historicalOutput = (id: string) => raw(archived.commands[id]).stdout;
Deno.test('both local drivers must commit the same rows after rollback', () => {
  assert.throws(() => check.localTransactions(historicalOutput('upstreams')));
  if (receipt.scope !== 'full') return;
  const { local } = JSON.parse(output('upstreams'));
  check.localTransactions(JSON.stringify({ local }));
  for (const engine of ['sqlite', 'turso']) {
    for (const rows of [undefined, [], [...local.rows[engine], { id: 2, name: 'discard' }]]) {
      const changed = { ...local, rows: { ...local.rows, [engine]: rows } };
      assert.throws(() => check.localTransactions(JSON.stringify({ local: changed })));
    }
  }
});
Deno.test('the old graph cannot qualify the integrated workspace', () => {
  assert.throws(() => check.graph(historicalOutput('graph')), /stale integration graph/);
  if (receipt.scope !== 'full') return;
  const active = JSON.parse(output('graph'));
  assert.throws(
    () => check.graph(JSON.stringify({ ...active, integration: active.base })),
    /stale integration graph/,
  );
});
Deno.test('the active evidence retains each unresolved W0 gate and cannot authorize W1', () => {
  const u = receipt.scope === 'full' ? JSON.parse(output('upstreams')) : {};
  if (u.verifiedSource || u.baseline) {
    assert.throws(
      () => check.upstreams(output('upstreams'), u.head, u.tree, undefined, u.main),
      /private evidence store required/,
    );
  }
  if (
    Deno.permissions.querySync({ name: 'run', command: 'git' }).state ===
      'granted'
  ) {
    const head = git('rev-parse', 'HEAD');
    // In a shallow or squashed checkout, require the archived bytes to match
    // HEAD and prove that the full verifier refuses the missing ancestry.
    if (!git('rev-list', head).split('\n').includes(historical)) {
      const key = Deno.readTextFileSync(dir + '/current.sha256').trim();
      assert.equal(sha(text), key);
      committed(head, dir + '/reruns/' + key + '.json', key);
      for (const [path, hash] of Object.entries<string>(receipt.inputs)) {
        if (path.startsWith(dir + '/')) committed(head, path, hash);
      }
      for (
        const [id, hash] of Object.entries<string | null>(receipt.commands)
      ) {
        if (!hash) continue;
        const data = raw(hash);
        committed(head, dir + '/raw/' + hash + '.json', hash);
        assert.equal(data.revision, receipt.revision);
        assert.equal(data.tree, receipt.tree);
        assert.equal(data.dependencyDigest, dependencies(id, receipt.inputs));
      }
      assert.throws(() => ancestor(historical, head));
      assert.throws(() => verify(text));
      return;
    }
  }
  assert.deepEqual(verify(text), [
    ...(receipt.scope === 'transactions-only'
      ? [
        'native raw transaction handle remains usable after exit',
        'effect raw transaction handle remains usable after exit',
      ]
      : []),
    ...u.verifiedSource ? [] : ['Lane 8 immutable revision or pinned rerun'],
    ...u.baseline ? [] : ['five guarded PG18 baseline runs'],
    ...receipt.commands.studio === null ? ['Studio offline matrix and PostgreSQL fallback'] : [],
    ...u.verifiedSource ? ['Lane 8 requires private evidence and companion verification'] : [],
    ...u.baseline ? ['guarded PG18 runs require private evidence verification'] : [],
    ...Deno.permissions.querySync({ name: 'run', command: 'git' }).state === 'granted'
      ? []
      : ['Git verification requires --allow-run=git'],
    'independent PLAN-EVAL on this receipt',
  ]);
});
Deno.test('missing provenance, swapped commands, inexact policy and invented success fail closed', () => {
  for (
    const patch of [
      { status: receipt.status === 'measured' ? 'blocked' : 'measured' },
      { studio: receipt.studio === 'pending' ? 'pgweb' : 'pending' },
      { inputs: {} },
      { revision: 'a2'.repeat(20) },
      { base: null },
      { companion: null },
      { commands: {} },
      { policy: { ...receipt.policy, alpha: '^0.1.0-alpha.1' } },
      { commands: { ...receipt.commands, dto: receipt.commands.effect } },
    ]
  ) {
    assert.throws(() => verify(JSON.stringify({ ...receipt, ...patch })));
  }
  assert.throws(() => raw('../verification-receipt'));
  assert.throws(() => verify(text, undefined, '{"verdict":"APPROVED"}'));
});
Deno.test('DTO checks walk lazy edges, recalculate gzip and reject a hidden driver', () => {
  const x = JSON.parse(historicalOutput('dto'));
  for (const problem of ['lazy', 'size', 'driver', 'hydrate']) {
    const test = structuredClone(x), s = test.selected;
    const entry = s.manifest['Form.tsx'];
    if (problem === 'lazy') entry.dynamicImports = ['missing'];
    if (problem === 'size') {
      s.chunks[entry.file] += 15365;
      s.gzip += 15365;
      test.delta += 15365;
    }
    if (problem === 'driver') s.graph[entry.file].push('node:fs');
    if (problem === 'hydrate') s.hydrated = false;
    assert.throws(() => check.dto(JSON.stringify(test)));
  }
});
Deno.test('Effect cycles, leakage and borrower deadline are mandatory on each driver', () => {
  const original = output('effect');
  const line = original.split('\n').find((l) => l.startsWith('{'))!;
  for (const k of [0, 1]) {
    for (const key of ['leaks', 'stale', 'escaped', 'used', 'committed', 'cycles', 'borrowMs']) {
      const x = JSON.parse(line);
      x.results[k][key] = key === 'borrowMs' ? Array(100).fill(2000) : 1;
      assert.throws(() => check.effect(original.replace(line, JSON.stringify(x))));
    }
  }
});
Deno.test('MSSQL network errors cannot impersonate missing GA and RC cannot promote', () => {
  const sql = receipt.scope === 'full' ? output('mssql') : historicalOutput('mssql');
  assert.throws(() => check.mssql(historicalOutput('mssql')));
  if (receipt.scope === 'full') {
    check.mssql(sql);
    const [compile, rc] = sql.split('\n');
    const { preview } = JSON.parse(rc);
    for (
      const patch of [
        { exit: 1 },
        { args: [] },
        { lock: sha('other') },
        { result: { ...preview.result, page: [preview.result.head] } },
        { result: { ...preview.result, head: preview.result.page[0] } },
        { result: { ...preview.result, ref: preview.result.ref.slice(1) } },
      ]
    ) {
      const changed = { ...JSON.parse(rc), preview: { ...preview, ...patch } };
      assert.throws(() => check.mssql(compile + '\n' + JSON.stringify(changed)));
    }
  }
  assert.throws(() => check.mssql(sql.replace('Could not find', 'Timeout')));
  assert.throws(() => check.mssql(sql.replace('"enabled":false', '"enabled":true')));
});
Deno.test('Studio needs all lanes and a verified offline PostgreSQL fallback', () => {
  const image = 'sha256:' + 'ab'.repeat(32);
  const row = (engine: string) => ({
    engine,
    image,
    args: ['run', '--rm', '--network', 'none', image],
    tool: 'studio',
    status: 200,
    exit: 0,
    readyMs: 5000,
    launched: true,
    challenge: sha(engine),
    mysql2: engine === 'mysql' ? sha(engine) : undefined,
    observed: sha(engine),
    bound: true,
    schema: true,
    read: true,
    lock: hashFile(dir + '/fixtures/studio/package-lock.json'),
    assets: 'cd'.repeat(32) as string | null,
    runner: 'runner@' + image,
    build: [
      'build',
      '--build-arg',
      'RUNNER=runner@' + image,
      '--build-arg',
      'ENGINE=' + engine,
      '-t',
      'rfc0019-studio-' + engine,
      dir + '/fixtures/studio',
    ],
    requests: [{ host: '127.0.0.1', port: 4984, blocked: false, ui: true }],
    server: [{
      call: 'connect',
      port: ({ postgres: 5432, mysql: 3306, mssql: 1433 } as Record<string, number>)[engine] ?? 0,
      blocked: false,
    }],
  });
  const rows = ['postgres', 'mysql', 'mssql', 'sqlite'].map(row);
  const test = { rows, postgres: 'studio', disabled: [] as string[] };
  check.studio(JSON.stringify(test));
  // The SQLite server reads a file. It need not dial a database server.
  rows[3].server = [];
  check.studio(JSON.stringify(test));
  rows[3].bound = false;
  assert.throws(() => check.studio(JSON.stringify(test)));
  rows[3].bound = true;
  const external = structuredClone(test);
  external.rows[3].server = [{ call: 'connect', port: 443, blocked: true }];
  assert.throws(() => check.studio(JSON.stringify(external)));
  const missing = structuredClone(test);
  missing.rows[0].server = [];
  assert.throws(() => check.studio(JSON.stringify(missing)));
  rows[1].server.push({ call: 'connect', port: 443, blocked: true });
  assert.throws(() => check.studio(JSON.stringify(test)));
  rows.push({
    ...rows[0],
    assets: null,
    tool: 'pgweb',
    args: [...rows[0].args, 'pgweb'],
    requests: [{ ...rows[0].requests[0], port: 8081 }],
    challenge: sha('pgweb'),
    observed: sha('pgweb'),
  });
  test.postgres = 'pgweb';
  test.disabled = ['mysql'];
  check.studio(JSON.stringify(test));
  rows[4].readyMs = 5001;
  assert.throws(() => check.studio(JSON.stringify(test)));
});
Deno.test('raw handle reuse stays blocked even when facade and native plugin checks pass', () => {
  const original = output('effect');
  assert.equal(check.effect(original).length, 2);
  const line = original.split('\n').find((l) => l.startsWith('{'))!;
  assert.throws(() => check.effect(original.replace('wrapper-only', 'driver')));
  for (
    const field of [
      'captureText',
      'redactedError',
      'redactedStatus',
      'leaks',
      'attributeViolations',
    ]
  ) {
    const row = JSON.parse(line);
    row.nativeOtel[field] = typeof row.nativeOtel[field] === 'number' ? 1 : !row.nativeOtel[field];
    assert.throws(() => check.effect(original.replace(line, JSON.stringify(row))));
  }
  const result = JSON.parse(output('transactions'));
  result.failures.at(-1).depth = 0;
  assert.throws(() => check.transactions(JSON.stringify(result)));
});

Deno.test('the integrated upstream probe rejects stale tools, missing Turso and invalid Kit controls', () => {
  if (receipt.scope !== 'full') return;
  const u = JSON.parse(output('upstreams'));
  const inspect = (value: unknown) =>
    check.inspectUpstreams(JSON.stringify(value), u.head, u.tree, u.main);
  inspect(u);
  for (
    const patch of [
      { aspire: { ...u.aspire, cli: '17.0.1' } },
      { aspire: { ...u.aspire, version: '17.0.0' } },
      {
        registry: u.registry.filter((r: { name: string }) => r.name !== '@tursodatabase/database'),
      },
      { aspire: { ...u.aspire, integrations: { ...u.aspire.integrations, extra: 'unexpected' } } },
      { filters: { ...u.filters, node: 'v26.8.2' } },
      {
        filters: {
          ...u.filters,
          result: [{ ...u.filters.result[0], publicDocs: true }, u.filters.result[1]],
        },
      },
      { filters: { ...u.filters, result: [...u.filters.result].reverse() } },
      { verifiedSource: { ...u.verifiedSource, digest: 'invalid' } },
      { baseline: 'unverified' },
    ]
  ) assert.throws(() => inspect({ ...u, ...patch }));
});

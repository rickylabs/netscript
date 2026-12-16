import { strict as assert } from 'node:assert';
import { dir } from './evidence.ts';
import { raw, verify } from './verify-receipt.ts';
import * as check from './thresholds.ts';
const text = Deno.readTextFileSync(dir + '/verification-receipt.json');
const receipt = JSON.parse(text);
const output = (id: string) => raw(receipt.commands[id]).stdout;
Deno.test('a partial snapshot is readable but cannot authorize W1', () => {
  assert.deepEqual(verify(text), [
    'Lane 8 immutable revision or pinned rerun',
    'five guarded PG18 baseline runs',
    'Studio offline matrix and PostgreSQL fallback',
    'independent PLAN-EVAL on this receipt',
  ]);
});
Deno.test('missing provenance, swapped commands, inexact policy and invented success fail closed', () => {
  for (
    const patch of [
      { status: 'measured' },
      { inputs: {} },
      { evaluated: {} },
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
  const x = JSON.parse(output('dto'));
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
  const sql = output('mssql');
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
    schema: true,
    read: true,
    lock: 'ab'.repeat(32),
    assets: 'cd'.repeat(32),
    runner: 'runner@' + image,
    build: ['RUNNER=runner@' + image, 'ENGINE=' + engine],
    requests: [{ blocked: false }],
    server: [{ blocked: false }],
  });
  const rows = ['postgres', 'mysql', 'mssql', 'sqlite'].map(row);
  const test = { rows, postgres: 'studio', disabled: [] as string[] };
  check.studio(JSON.stringify(test));
  rows[1].server[0].blocked = true;
  assert.throws(() => check.studio(JSON.stringify(test)));
  rows.push({ ...rows[0], tool: 'pgweb', args: [...rows[0].args, 'pgweb'] });
  test.postgres = 'pgweb';
  test.disabled = ['mysql'];
  check.studio(JSON.stringify(test));
  rows[4].readyMs = 5001;
  assert.throws(() => check.studio(JSON.stringify(test)));
});

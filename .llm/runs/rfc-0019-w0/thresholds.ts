import { strict as assert } from 'node:assert';
import { digest, guarded, recovery, revision } from './baseline.ts';
import { base, companion, lane, pinnedMain } from './evidence.ts';
import { candidates, order } from './graph.ts';
import { cover, inventory } from './inventory.ts';

type Island = {
  variant: string;
  exit: number;
  hydrated: boolean;
  validation: string[];
  forbidden: string[];
  gzip: number;
  manifest: Record<string, { file: string; imports?: string[]; dynamicImports?: string[] }>;
  graph: Record<string, string[]>;
  chunks: Record<string, number>;
};
function island(x: Island) {
  assert.equal(x.exit, 0);
  assert.equal(x.hydrated, true);
  assert.deepEqual(x.validation, ['invalid', 'valid', 'valid', 'invalid']);
  const files = new Set<string>();
  let size = 0, blocked = false;
  function visit(key: string) {
    const row = x.manifest[key];
    assert(row && row.file.endsWith('.js'), key);
    if (files.has(row.file)) return;
    files.add(row.file);
    const n = x.chunks[row.file];
    assert(Number.isSafeInteger(n) && n > 0);
    size += n;
    const names = x.graph[row.file];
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
  assert.equal(size, x.gzip);
  assert.equal(files.size, Object.keys(x.chunks).length);
  assert(Array.isArray(x.forbidden));
  return !blocked && !x.forbidden.length;
}
export function dto(stdout: string): string {
  const { browser, control, derived, selected, delta } = JSON.parse(stdout);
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
export function effect(stdout: string): void {
  assert.match(stdout, /1 passed \| 0 failed/);
  const lines = stdout.split('\n').filter((x) => x.startsWith('{'));
  assert.equal(lines.length, 1);
  const p = JSON.parse(lines[0]);
  assert.equal(p.postgres, '18.6');
  assert.deepEqual(p.denied, [
    'migration_owner',
    'replication_reader',
    'tenant_runtime without role',
  ]);
  assert.equal(p.results.length, 2);
  for (const [i, x] of p.results.entries()) {
    assert.equal(x.driver, ['native', 'effect'][i]);
    assert.deepEqual(x.rows, [[{ id: 1, tenant: 'tenant-sentinel-A' }], [{
      id: 2,
      tenant: 'tenant-sentinel-B',
    }]]);
    assert.equal(x.cycles, 100);
    assert.equal(x.poolSize, 1);
    assert.equal(x.borrowMs.length, 100);
    assert(x.borrowMs.every((n: number) => Number.isFinite(n) && n >= 0 && n < 2000));
    assert.equal(x.maxBorrowMs, Math.max(...x.borrowMs));
    for (const name of ['used', 'committed', 'escaped', 'stale', 'leaks']) {
      assert.equal(x[name], 0, name);
    }
    assert.equal(x.spans, 102);
    assert.deepEqual(x.wrapperStatements, [
      'BEGIN',
      'SET LOCAL ROLE',
      'set_config',
      'COMMIT or ROLLBACK',
    ]);
  }
}
export function mssql(stdout: string): void {
  const lines = stdout.split('\n').map((x) => JSON.parse(x));
  const result = lines.at(-1);
  assert.equal(result.orm, '1.0.0');
  // This base freezes the refusal. Promotion requires a new reviewed GA receipt.
  assert.equal(result.enabled, false);
  assert.equal(result.fallback, 'QB/joins');
  assert.equal(result.code, 'db.capability.unsupported');
  assert.equal(result.resolverExit, 1);
  assert.match(result.stderr, /Could not find npm package 'drizzle-orm' matching '1\.0\.0'\./);
  assert.equal(result.rc, '1.0.0-rc.6');
  assert.equal(lines[0].mode, 'compile-only');
  const sql = lines[0].statements;
  assert.equal(sql.length, 3);
  for (const q of sql) assert(/w0_posts/i.test(q.sql) && /w0_authors/i.test(q.sql));
  assert.match(sql[0].sql, /inner join/i);
  assert.match(sql[1].sql, /offset/i);
}
export function transactions(stdout: string): void {
  const { cases, failures } = JSON.parse(stdout);
  assert.deepEqual(failures, ['40001', '40P01', '23505'].map((code) => ({ code, attempts: 1 })));
  assert.equal(cases.length, 4);
  for (const [i, x] of cases.entries()) {
    assert.equal(x.mode, ['raw', 'qb', 'guarded', 'pipelined'][i]);
    assert.deepEqual(
      x.statements,
      i === 2 ? ['BEGIN', 'SET', 'SELECT', 'SELECT', 'SELECT', 'COMMIT'] : ['SELECT', 'SELECT'],
    );
    assert.equal(x.readyForQuery, x.statements.length);
    assert.equal(x.sendBursts, i === 3 ? 1 : x.readyForQuery);
  }
}
export function studio(stdout: string): void {
  const { rows, postgres, disabled } = JSON.parse(stdout);
  const engines = ['postgres', 'mysql', 'mssql', 'sqlite'];
  const failed: string[] = [];
  for (const [i, row] of rows.entries()) {
    assert.equal(row.engine, i === 4 ? 'postgres' : engines[i]);
    assert.equal(row.tool, i === 4 ? 'pgweb' : 'studio');
    assert.equal(row.exit, 0);
    digest(row.lock);
    digest(row.assets);
    assert.match(row.runner, /@sha256:[a-f0-9]{64}$/);
    assert.match(row.image, /^sha256:[a-f0-9]{64}$/);
    digest(row.image.slice(7));
    assert.deepEqual(row.args, [
      'run',
      '--rm',
      '--network',
      'none',
      row.image,
      ...(i === 4 ? ['pgweb'] : []),
    ]);
    assert(
      row.build.includes('ENGINE=' + row.engine) && row.build.includes('RUNNER=' + row.runner),
    );
    assert(Array.isArray(row.requests) && row.requests.length > 0 && Array.isArray(row.server));
    const pass = row.status === 200 && Number.isFinite(row.readyMs) && row.readyMs > 0 &&
      row.readyMs <= 5000 &&
      row.schema === true && row.read === true && row.server.length > 0 &&
      [...row.requests, ...row.server].every((r) => r.blocked === false);
    if (i === 4) {
      assert(pass, 'offline pgweb read failed');
      assert.equal(row.image, rows[0].image);
    } else if (!pass) failed.push(row.engine);
  }
  assert.equal(rows.length, failed.length ? 5 : 4);
  assert.equal(postgres, failed.length ? 'pgweb' : 'studio');
  assert.deepEqual(disabled, failed.filter((x) => x !== 'postgres'));
}
export function graph(stdout: string): void {
  const g = JSON.parse(stdout);
  assert.equal(g.base, base);
  assert.deepEqual(g.candidates, candidates);
  const members = inventory();
  cover(members, g.paths);
  assert.deepEqual(Object.keys(g.imports).sort(), members.map((m) => m.name).sort());
  const edges: Record<string, string[]> = {};
  for (const [name, paths] of Object.entries<string[]>(g.imports)) {
    edges[name] = paths.map((p) => {
      assert(g.paths.includes(p), p);
      return p.split('/').slice(0, 2).join('/');
    });
  }
  for (const dep of ['@netscript/mcp', '@netscript/mcp/cli', '@netscript/sdk/auto-update']) {
    assert(g.imports['@netscript/cli'].includes(dep));
  }
  assert.deepEqual(order(edges), g.currentOrder);
  const core = '@netscript/database-drizzle';
  const dialects = ['postgres', 'mysql', 'mssql', 'turso', 'sqlite'].map((x) => core + '-' + x);
  (edges[core] ??= []).push('@netscript/database');
  for (const d of dialects) (edges[d] ??= []).push(core);
  for (const p of ['auth', 'workers', 'sagas', 'triggers', 'streams']) {
    edges['@netscript/plugin-' + p].push(...dialects);
  }
  assert.deepEqual(order(edges), g.candidateOrder);
  for (const pin of candidates) {
    assert.deepEqual(
      g.pins[pin],
      order(edges).map((x) => 'jsr:' + x + '@' + pin),
    );
  }
  assert.equal(g.negative.length, 2);
  for (const [i, x] of g.negative.entries()) {
    digest(x.digest);
    assert(x.args.includes(['--no-lock', '--frozen'][i]));
    assert.equal(x.exit, 0);
    assert.equal(x.accepted, false);
    assert(x.nonExactOrWrong.includes('jsr:@netscript/auth-kv-oauth@^0.0.12-canary.3/providers'));
    assert.equal(x.mixedModules, 189);
    assert.equal(x.versions['0.0.12-canary.6'], 189);
    assert.equal(new Set(x.wrong).size, 9);
  }
}
export function upstreams(stdout: string, head: string, tree: string, store?: string): string[] {
  const u = JSON.parse(stdout);
  assert.equal(u.head, head);
  assert.equal(u.tree, tree);
  assert.equal(u.base, base);
  assert.equal(u.pinnedMain, pinnedMain);
  assert.equal(u.main, base);
  assert.equal(u.archive.companion, companion);
  revision(u.archive.head);
  assert.equal(u.archive.sources.length, 4);
  for (const [i, s] of u.archive.sources.entries()) {
    assert.equal(s.path, lane[i]);
    digest(s.sha256);
    assert.equal(s.sha256, u.archive.files[s.path]);
    assert.equal(s.atSupplied, '');
  }
  for (const hash of Object.values(u.archive.files)) digest(hash);
  assert.equal(u.aspire.exit, 0);
  digest(u.aspire.sdkSha256);
  assert.match(u.aspire.cli, /^17\.0\./);
  assert.deepEqual(u.aspire.signatures, [
    'withArgs(args: string[]): PostgresServerResourcePromise;',
    'withPgWeb(options?: WithPgWebOptions): PostgresServerResourcePromise;',
  ]);
  for (const name of ['JavaScript', 'PostgreSQL', 'MySql', 'SqlServer']) {
    assert.match(
      u.aspire.integrations['Aspire.Hosting.' + name + '/17.0.0'],
      /^[a-zA-Z0-9+/]{86}==$/,
    );
  }
  const pins = Object.fromEntries(
    u.registry.map((r: { name: string; pinned: string; latestStable: string }) => {
      assert(/^\d+\.\d+\.\d+$/.test(r.latestStable));
      if (r.name === 'effect') assert(r.latestStable.startsWith('4.'));
      return [r.name, r.pinned];
    }),
  );
  assert.deepEqual(pins, {
    'drizzle-kit': '1.0.0-rc.6',
    'drizzle-orm': '1.0.0-rc.6',
    'drizzle-pulse': '0.5.0',
    effect: '4.2.0',
    '@effect/sql-pg': '4.2.0',
  });
  assert.equal(u.ga.length, 2);
  for (const [i, r] of u.ga.entries()) {
    const name = ['drizzle-orm', 'drizzle-kit'][i];
    assert.equal(r.exit, 1);
    assert(r.stderr.includes(`Could not find npm package '${name}' matching '1.0.0'.`));
  }
  assert.equal(u.wal.exit, 0);
  assert.deepEqual(u.wal.raw, {
    kitExports: ['check', 'exportSql', 'generate', 'pull', 'push', 'up'],
    routes: [['POST', '/subscribe'], ['POST', '/pull'], ['POST', '/load-more']],
    wal: ['relation', 'insert', 'update', 'delete'],
    requiresParse: true,
    embedded: [2],
  });
  const missing: string[] = [];
  if (!u.verifiedSource) missing.push('Lane 8 immutable revision or pinned rerun');
  else {
    assert(store, 'private evidence store required');
    revision(u.verifiedSource.revision);
    assert.deepEqual(recovery(store, u.verifiedSource.digest), u.verifiedSource.hashes);
  }
  if (!u.baseline) missing.push('five guarded PG18 baseline runs');
  else {
    assert(store, 'private evidence store required');
    guarded(store, u.baseline);
  }
  return missing;
}

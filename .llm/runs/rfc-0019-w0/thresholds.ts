import { scoped } from './scoped-thresholds.ts';
export { scoped };
import { parity } from './parity-thresholds.ts';
import { validate } from './verify-studio-offline.ts';
import { strict as assert } from 'node:assert';
import { digest, guarded, recovery, revision } from './baseline.ts';
import { validateArchive } from './companion.ts';
import { base, dir, hashFile, integration, lane, pinnedMain } from './evidence.ts';
import { candidates, order, project } from './graph.ts';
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
export function effect(stdout: string): string[] {
  const blockers: string[] = [];
  assert.match(stdout, /\b2 passed \| 0 failed\b/);
  const lines = stdout.split('\n').filter((x) => x.startsWith('{'));
  assert.equal(lines.length, 2);
  parity(lines[1]);
  const p = JSON.parse(lines[0]);
  assert.equal(p.postgres, '18.6');
  const telemetry = p.nativeOtel;
  assert.equal(p.effectOtel, 'wrapper-only');
  assert.equal(telemetry.redactedStatus, true);
  assert.equal(telemetry.attributeViolations, 0);
  assert.equal(telemetry.captureText, false);
  assert.equal(telemetry.filter, 'metadata-only');
  assert.equal(telemetry.redactedError, true);
  assert.equal(telemetry.leaks, 0);
  assert(Number.isSafeInteger(telemetry.spans) && telemetry.spans > 100);
  assert(
    Number.isSafeInteger(telemetry.failures) && telemetry.failures > 0 &&
      telemetry.failures < telemetry.spans,
  );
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
    // These pins are known to leave the raw capabilities usable. They are mandatory
    // negative controls on both paths, never a way to earn a scoped pass.
    assert.deepEqual(x.raw, { reads: 102, denied: 102, usable: 102, closed: 0 });
    blockers.push(x.driver + ' raw transaction handle remains usable after exit');
    assert.deepEqual(x.wrapperStatements, [
      'BEGIN',
      'SET LOCAL ROLE',
      'set_config',
      'COMMIT or ROLLBACK',
    ]);
  }
  return blockers;
}
// Only a complete run may evaluate the defended port as the chosen design.
export function transactionIssues(
  scope: unknown,
  runs: { effect: string; transactions: string; scoped: string },
): string[] {
  assert(scope === 'transactions-only' || scope === 'full');
  const rawLimitations = effect(runs.effect);
  transactions(runs.transactions);
  assert.equal(scoped(runs.scoped), 646);
  return scope === 'transactions-only' ? rawLimitations : [];
}
export function mssql(stdout: string): void {
  const lines = stdout.split('\n').map((x) => JSON.parse(x));
  assert.equal(lines.length, 2);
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
  const live = result.preview;
  assert.match(live.runner, /^\S+@sha256:[a-f0-9]{64}$/);
  assert.match(live.image, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(live.build, [
    'build',
    '--quiet',
    '--build-arg',
    'RUNNER=' + live.runner,
    '-f',
    'mssql-rqb/Dockerfile',
    '.',
  ]);
  assert.deepEqual(live.args, ['run', '--rm', '--network', 'none', live.image]);
  assert.equal(live.lock, hashFile(dir + '/fixtures/studio/package-lock.json'));
  assert.equal(live.exit, 0);
  assert.deepEqual(live.result, {
    mode: 'sql-server-2022',
    page: [{ id: 3, posts: [{ id: 31, author: 3 }, { id: 32, author: 3 }] }],
    head: { id: 2, posts: [{ id: 21, author: 2 }] },
    ref: [{ id: 2, post: 21 }, { id: 3, post: 31 }, { id: 3, post: 32 }, { id: 4, post: 41 }],
  });
}
export function transactions(stdout: string): void {
  const { cases, failures } = JSON.parse(stdout);
  assert.deepEqual(
    failures,
    ['pool', 'orm'].flatMap((api, depth) =>
      ['40001', '40P01', '23505'].map((code) => ({ api, code, depth, attempts: 1, remaining: 0 }))
    ),
  );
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
  validate(JSON.parse(stdout));
}
export function graph(stdout: string): void {
  const g = JSON.parse(stdout);
  assert.equal(g.base, base);
  assert.equal(g.integration, integration, 'stale integration graph');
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
  const projection = project(edges);
  assert.deepEqual(projection.candidateOrder, g.candidateOrder);
  assert.deepEqual(projection.projected, g.projected);
  for (const pin of candidates) {
    assert.deepEqual(
      g.pins[pin],
      projection.candidateOrder.map((x) => 'jsr:' + x + '@' + pin),
    );
  }
  assert.equal(g.negative.length, 2);
  for (const [i, x] of g.negative.entries()) {
    digest(x.digest);
    assert(x.args.includes(['--no-lock', '--frozen'][i]));
    assert.equal(x.exit, 0);
    assert.equal(x.accepted, false);
    assert(x.nonExactOrWrong.includes('jsr:@netscript/auth-kv-oauth@^0.0.12-canary.3/providers'));
    assert(x.args.includes('--minimum-dependency-age=0'));
    assert(x.mixedModules > 0 && x.wrong.length > 0);
    assert(x.versions['0.0.12-canary.3'] > 0);
    assert.equal(
      x.mixedModules,
      Object.entries<number>(x.versions).filter(([v]) => v !== '0.0.12-canary.3').reduce(
        (n, [, count]) => n + count,
        0,
      ),
    );
  }
}
// Historical receipts predate this probe. Only new full captures can qualify.
export function localTransactions(stdout: string): void {
  const rows = [{ id: 1, name: 'first' }, { id: 3, name: 'last' }];
  assert.deepEqual(JSON.parse(stdout).local, {
    argv: ['deno', 'run', '--frozen', '-A', 'upstreams/local.ts'],
    exit: 0,
    rows: { sqlite: rows, turso: rows },
  });
}
// The pinned predecessor used a different CLI, SDK and registry set.
// Historical observations can only contribute unresolved gates.
export function historicalUpstreams(
  stdout: string,
  head: string,
  tree: string,
  main: string,
): string[] {
  const { missing, references } = inspectUpstreams(stdout, head, tree, main, true);
  assert.deepEqual(references, []);
  return missing;
}
export function upstreams(
  stdout: string,
  head: string,
  tree: string,
  store?: string,
  main: string = base,
  companionRoot?: string,
): string[] {
  const { missing, references } = inspectUpstreams(stdout, head, tree, main);
  if (references.length) {
    assert(store, 'private evidence store required');
    const u = JSON.parse(stdout);
    if (u.verifiedSource) {
      assert(companionRoot, 'read-only companion checkout required');
      assert.deepEqual(recovery(store, u.verifiedSource.digest, companionRoot), u.verifiedSource);
    }
    if (u.baseline) guarded(store, u.baseline);
  }
  return missing;
}
// Reading public hashes does not verify private content. The verifier must
// append all unauthenticated references to its blockers during offline inspection.
export function inspectUpstreams(
  stdout: string,
  head: string,
  tree: string,
  main: string,
  historical = false,
): { missing: string[]; references: string[] } {
  const u = JSON.parse(stdout);
  assert.equal(u.head, head);
  assert.equal(u.tree, tree);
  assert.equal(u.base, base);
  assert.equal(u.pinnedMain, pinnedMain);
  assert.equal(u.main, main);
  validateArchive(u.archive);
  assert.equal(u.aspire.exit, 0);
  digest(u.aspire.sdkSha256);
  const version = historical ? '17.0.0' : '17.0.2';
  if (historical) assert.match(u.aspire.cli, /^17\.0\./);
  else {
    assert.equal(u.aspire.cli.split('+')[0], version);
    assert.equal(u.aspire.version, version);
    assert.match(u.filters.node, /^v24\.\d+\.\d+$/);
    assert.equal(Object.keys(u.aspire.integrations).length, 4);
    const state = { targetExists: true, siblingExists: true, enumExists: true };
    assert.deepEqual(u.filters, {
      argv: ['deno', 'run', '--frozen', '-A', 'upstreams/kit-filters.ts'],
      exit: 0,
      node: u.filters.node,
      result: [
        {
          filters: ['--schemaFilter=isolated'],
          exit: 0,
          attemptedDrop: false,
          publicDocs: false,
          ...state,
        },
        {
          filters: ['--tablesFilter=docs', '--schemaFilter=public'],
          exit: 1,
          attemptedDrop: true,
          publicDocs: true,
          ...state,
        },
      ],
    });
  }
  assert.deepEqual(u.aspire.signatures, [
    'withArgs(args: string[]): PostgresServerResourcePromise;',
    'withPgWeb(options?: WithPgWebOptions): PostgresServerResourcePromise;',
  ]);
  for (const name of ['JavaScript', 'PostgreSQL', 'MySql', 'SqlServer']) {
    assert.match(
      u.aspire.integrations['Aspire.Hosting.' + name + '/' + version],
      /^[a-zA-Z0-9+/]{86}==$/,
    );
  }
  assert.equal(u.registry.length, historical ? 5 : 6);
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
    ...historical ? {} : { '@tursodatabase/database': '0.8.4' },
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
  const missing: string[] = [], references: string[] = [];
  if (u.verifiedSource === undefined) missing.push('Lane 8 immutable revision or pinned rerun');
  else {
    const source = u.verifiedSource;
    assert(['original', 'rerun'].includes(source.kind));
    revision(source.revision);
    digest(source.digest);
    assert.deepEqual(Object.keys(source.hashes).sort(), [...lane].sort());
    for (const path of lane) digest(source.hashes[path]);
    assert.equal(new Set(Object.values(source.hashes)).size, lane.length);
    references.push('Lane 8 requires private evidence and companion verification');
  }
  if (u.baseline === undefined) missing.push('five guarded PG18 baseline runs');
  else {
    digest(u.baseline);
    references.push('guarded PG18 runs require private evidence verification');
  }
  return { missing, references };
}

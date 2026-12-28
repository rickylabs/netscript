import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineDbSpace, pgExtension } from '../mod.ts';
import {
  createMigrationPort,
  migrationDigest,
  type MigrationSpace,
} from '../src/migrations/mod.ts';
import { planDigest } from '../src/domain/migration-plan.ts';
import { MemoryMigrationStore } from '../src/testing/memory-migration-store.ts';

const step = async (id: string, sql = 'SELECT 1;') => ({
  id,
  sql,
  digest: await migrationDigest(sql),
});
const base = await step('0001_init');
const second = await step('0002_change', 'SELECT 2; SELECT 3;');
const account = defineDbSpace('users', { schema: {}, migrations: [base] });
const sales = defineDbSpace('sales', {
  schema: {},
  dependsOn: ['users'],
  migrations: [base, second],
});
const target = 'app';
const storeState = { catalogDigest: 'a'.repeat(64), matchesSchema: true, journal: [] };
const extension = (name: string, version = '1.2') =>
  pgExtension(name, {
    version,
    schema: 'ext',
    columns: {},
    helpers: {},
    dto: {},
    kitFilter: [name],
  });
const requirement = { version: '1.2', schema: 'ext' };
const vector = { ...requirement, name: 'vector' };
const available = { ...requirement, permitted: true, installed: false };
const location = { target, spaces: [sales, account] };

function setup(spaces: readonly MigrationSpace[] = location.spaces) {
  const store = new MemoryMigrationStore();
  const port = createMigrationPort({ target, spaces, store });
  return { port, store };
}

Deno.test('normalized UTF-8 and ordered per-schema journals are reproducible without embedding SQL', async () => {
  assertEquals(
    await migrationDigest('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  assertEquals(await migrationDigest('λ\r\n雪'), await migrationDigest('λ\n雪'));
  assertEquals((await migrationDigest('λ\r雪')) === (await migrationDigest('λ\n雪')), false);
  const { port, store } = setup();
  const plan = await port.plan(target);
  assert(Object.isFrozen(plan) && Object.isFrozen(plan.migrations[0]));
  assertEquals(plan, await setup([account, sales]).port.plan(target));
  assertEquals(plan.spaceIds, ['users', 'sales']);
  assertEquals(plan.migrations.map((s) => s.id), [
    'users.0001_init',
    'sales.0001_init',
    'sales.0002_change',
  ]);
  assert(!JSON.stringify(plan).includes('SELECT'));
  assertEquals((await port.verifyNoDrift(target)).changedSpaces, ['users', 'sales']);
  assertEquals(store.writes, []);
  const receipt = await port.apply(JSON.parse(JSON.stringify(plan)), {
    expectedDigest: plan.digest,
  });
  assertEquals(receipt, {
    target,
    planDigest: plan.digest,
    applied: plan.migrations.map((s) => s.id),
  });
  assertEquals(store.writes, receipt.applied);
  assertEquals(store.statements, ['SELECT 1', 'SELECT 1', 'SELECT 2', 'SELECT 3']);
  assertEquals(store.states.get('sales')?.journal[1].digest, second.digest);
  assertEquals((await port.verifyNoDrift(target)).changedSpaces, []);
  await assertRejects(() => port.apply(plan), DbError, 'stale_plan');
  const empty = await port.plan(target);
  assertEquals(empty.migrations, []);
  assertEquals((await port.apply(empty)).applied, []);
});

Deno.test('registration and selection reject collisions, orphan spaces, invalid steps and engines', async () => {
  const { port, store } = setup();
  for (const ids of [[], ['sales'], ['sales', 'users', 'users'], ['orphan']]) {
    await assertRejects(() => port.plan(target, ids));
  }
  assertEquals((await port.plan(target, ['users'])).spaceIds, ['users']);
  await assertRejects(() => port.plan('other'), DbError);
  assertThrows(() => createMigrationPort({ ...location, target: 'other', store }));
  for (
    const spaces of [
      [account, account],
      [sales],
      [{ ...account, migrations: [base, base] }],
      [{ ...account, migrations: [{ ...base, id: '../oops' }] }],
      [{ ...account, dialect: 'mysql' }],
      [{ ...account, namespace: 'public' }],
      [{ ...account, dependsOn: ['users'] }],
      [],
    ]
  ) assertThrows(() => setup(spaces));
  const adopted = defineDbSpace('legacy', { schema: {}, adoptPublic: true, migrations: [base] });
  assertEquals((await setup([adopted]).port.plan(target)).migrations[0].id, 'public.0001_init');
  assertEquals(store.writes, []);
});

Deno.test('tampering with a plan, its independent approval or registered SQL causes zero writes', async () => {
  const { port, store } = setup();
  const plan = await port.plan(target);
  for (
    const changed of [
      { ...plan, digest: 'f'.repeat(64) },
      { ...plan, target: 'wrong' },
      { ...plan, spaceIds: ['sales'] },
      { ...plan, baselineDigest: 'e'.repeat(64) },
      { ...plan, sql: 'SELECT x' },
      { ...plan, migrations: plan.migrations.map((s) => ({ ...s, path: 'untrusted' })) },
      { ...plan, migrations: plan.migrations.slice(1) },
      { ...plan, migrations: [...plan.migrations].reverse() },
    ]
  ) await assertRejects(() => port.apply(changed), DbError);
  for (
    const changed of [{ ...plan, migrations: plan.migrations.slice(1) }, {
      ...plan,
      spaceIds: ['sales', 'users'],
    }]
  ) {
    const digest = await planDigest(changed);
    await assertRejects(() => port.apply({ ...changed, digest }), DbError);
  }
  await assertRejects(() => port.apply(plan, { expectedDigest: '' }), DbError, 'digest_mismatch');
  for (
    const invalid of [
      { ...second, sql: 'SELECT 99;' },
      await step('x', ';-- empty'),
      await step('x', 'DO $open$'),
    ]
  ) {
    const altered = createMigrationPort({
      target,
      store,
      spaces: [account, { ...sales, migrations: [base, invalid] }],
    });
    await assertRejects(() => altered.apply(plan));
  }
  assertEquals(store.writes, []);
});

Deno.test('selection, metadata, approval and input plan are captured before awaiting', async () => {
  const migrations = [{ ...base }];
  const source = { ...account, migrations };
  const { port, store } = setup([source]);
  migrations[0].sql = 'altered';
  const ids = ['users'];
  const planning = port.plan(target, ids);
  ids[0] = 'changed';
  const original = await planning;
  const mutable = { ...original, migrations: [{ ...original.migrations[0] }] };
  const options = { expectedDigest: original.digest };
  const applying = port.apply(mutable, options);
  mutable.migrations[0].id = 'changed';
  options.expectedDigest = '';
  assertEquals((await applying).applied, ['users.0001_init']);
  assertEquals(store.statements, ['SELECT 1']);
});

Deno.test('apply rereads the catalog under lock and concurrent applications cannot replay', async () => {
  const { port, store } = setup();
  const plan = await port.plan(target);
  store.beforeLock = () => {
    store.states.set('sales', storeState);
  };
  await assertRejects(() => port.apply(plan), DbError, 'stale_plan');
  assert(store.reads.includes('held:sales'));
  assertEquals(store.writes, []);
  store.beforeLock = undefined;
  const current = await port.plan(target);
  const results = await Promise.allSettled([port.apply(current), port.apply(current)]);
  assertEquals(results.filter((r) => r.status === 'fulfilled').length, 1);
  assertEquals(store.writes.length, 3);
  const state = store.states.get('sales')!;
  store.states.set('sales', { ...state, matchesSchema: false });
  assertEquals((await port.verifyNoDrift(target)).changedSpaces, ['sales']);
  await assertRejects(() => port.plan(target), DbError, 'stale_plan');
});

Deno.test('invalid journal time, a gap or a digest rewrite cannot reach execution', async () => {
  const { port, store } = setup();
  const plan = await port.plan(target);
  const row = { id: base.id, digest: base.digest, appliedAt: '2026-12-01T00:00:00.000Z' };
  for (const change of [{ appliedAt: 'broken' }, { id: second.id }, { digest: 'f'.repeat(64) }]) {
    store.states.set('sales', { ...storeState, journal: [{ ...row, ...change }] });
    await assertRejects(() => port.apply(plan), DbError);
    await assertRejects(() => port.plan(target), DbError);
    assertEquals((await port.verifyNoDrift(target)).changedSpaces, ['users', 'sales']);
  }
  assertEquals(store.writes, []);
});

Deno.test('cancellation before admission or during preflight creates no journal', async () => {
  for (const when of ['before', 'waiting', 'reading', 'between']) {
    const { port, store } = setup();
    const plan = await port.plan(target);
    const controller = new AbortController();
    const abort = () => controller.abort(new Error('sensitive'));
    if (when === 'before') abort();
    if (when === 'waiting') store.beforeLock = abort;
    if (when === 'reading') store.afterRead = abort;
    if (when === 'between') store.abortAfterCommit = abort;
    await assertRejects(
      () => port.apply(plan, { signal: controller.signal }),
      DOMException,
      'cancelled',
    );
    assertEquals(store.writes, when === 'between' ? ['users.0001_init'] : []);
    assertEquals(store.states.size, when === 'between' ? 1 : 0);
  }
});

Deno.test('lost commit acknowledgement requires inspection and a fresh plan without automatic retry', async () => {
  for (const side of ['before', 'after'] as const) {
    const { port, store } = setup();
    const plan = await port.plan(target);
    store.lose = side;
    await assertRejects(() => port.apply(plan), DbError, 'unknown_commit_outcome');
    assertEquals(store.writes.length, side === 'before' ? 0 : 1);
    assertEquals(store.reads.slice(-2), ['free:users', 'free:sales']);
    store.lose = undefined;
    await assertRejects(() => port.apply(plan), DbError, 'stale_plan');
    const resumed = await port.plan(target);
    assertEquals(resumed.migrations.length, side === 'before' ? 3 : 2);
    await port.apply(resumed);
    assertEquals(store.writes, plan.migrations.map((s) => s.id));
  }
});

Deno.test('all extensions must pass before any installation or dependent DDL', async () => {
  const store = new MemoryMigrationStore();
  const spaces = [{ ...account, extensions: [extension('vector'), extension('citext')] }];
  const port = createMigrationPort({
    target,
    store,
    spaces,
    approvedExtensions: [vector, { ...vector, name: 'citext' }],
  });
  store.extensions.set('citext', available);
  store.extensions.set('vector', available);
  const plan = await port.plan(target);
  for (
    const change of [{ permitted: false }, { version: '4.0' }, { schema: 'other' }, {
      schema: 'pg_catalog',
    }]
  ) {
    store.extensions.set('vector', { ...available, ...change });
    await assertRejects(() => port.apply(plan), DbError);
  }
  store.extensions.delete('vector');
  await assertRejects(() => port.apply(plan), DbError);
  store.extensions.set('vector', available);
  await assertRejects(() => createMigrationPort({ target, store, spaces }).apply(plan), DbError);
  assertEquals(store.writes, []);
  await port.apply(plan);
  assertEquals(store.writes, ['extension:citext', 'extension:vector', 'users.0001_init']);
});

Deno.test('shared requirements are coherent and provisioned approvals and decisions bind the plan', async () => {
  const store = new MemoryMigrationStore();
  const spaces = [{ ...account, extensions: [extension('vector')] }, {
    ...sales,
    extensions: [extension('vector')],
  }];
  const make = (preProvisioned = false) =>
    createMigrationPort({
      target,
      store,
      spaces,
      approvedExtensions: [{ ...vector, preProvisioned }],
    });
  store.extensions.set('vector', available);
  await assertRejects(() => make(true).plan(target), DbError, 'policy.denied');
  const provision = await make().plan(target);
  store.extensions.set('vector', { ...available, installed: true });
  await assertRejects(() => make().apply(provision), DbError, 'stale_plan');
  const ready = await make().plan(target);
  await assertRejects(() => make(true).apply(ready), DbError, 'stale_plan');
  await assertRejects(
    () =>
      createMigrationPort({
        target,
        store,
        spaces: [spaces[0], { ...sales, extensions: [extension('vector', '8')] }],
        approvedExtensions: [{ name: 'vector' }],
      }).plan(target),
    DbError,
  );
  assertEquals(store.writes, []);
  await make(true).apply(await make(true).plan(target));
  assertEquals(store.writes, ['users.0001_init', 'sales.0001_init', 'sales.0002_change']);
});

Deno.test('transaction boundaries and extension management belong to the adapter', async () => {
  for (
    const command of [
      'BEGIN',
      '-- first\rCOMMIT',
      '/*outer /* inner */ */ End',
      'abort',
      'START /* transaction */ TRANSACTION',
      "prepare transaction 'id'",
      'Rollback',
      'CREATE/**/extension vector',
      'ALTER -- x\nEXTENSION vector',
      'drop extension vector',
    ]
  ) {
    const invalid = await step('bad', 'SELECT 1;' + command);
    const { port, store } = setup([{ ...account, migrations: [invalid] }]);
    await assertRejects(() => port.plan(target), DbError, 'policy.denied');
    assertEquals(store.writes, []);
  }
  const valid = await step('ok', "DO $$ BEGIN PERFORM 'COMMIT'; END $$;");
  const { port } = setup([{ ...account, migrations: [valid] }]);
  assertEquals((await port.plan(target)).migrations.length, 1);
});

Deno.test('cross-dialect migration planning supports mysql, mssql, sqlite, and turso spaces', async () => {
  const triggerStep = await step(
    '0001_trigger',
    'CREATE TABLE users__t (id INTEGER PRIMARY KEY);\n' +
      'CREATE TRIGGER users__trg AFTER INSERT ON users__t BEGIN SELECT 1; SELECT 2; END;',
  );
  for (const dialect of ['mysql', 'mssql', 'sqlite', 'turso'] as const) {
    const first = defineDbSpace('users', {
      dialect,
      schema: {},
      migrations: [dialect === 'sqlite' || dialect === 'turso' ? triggerStep : base],
    });
    const dep = defineDbSpace('sales', {
      dialect,
      schema: {},
      dependsOn: ['users'],
      migrations: [second],
    });
    const { port, store } = setup([dep, first]);
    const plan = await port.plan(target);
    const nsUsers = dialect === 'mssql' ? 'users' : 'users__';
    const nsSales = dialect === 'mssql' ? 'sales' : 'sales__';
    assertEquals(plan.spaceIds, ['users', 'sales']);
    assertEquals(plan.migrations.map((s) => s.id), [
      `${nsUsers}.${dialect === 'sqlite' || dialect === 'turso' ? '0001_trigger' : '0001_init'}`,
      `${nsSales}.0002_change`,
    ]);
    const receipt = await port.apply(plan, { expectedDigest: plan.digest });
    assertEquals(receipt.applied, plan.migrations.map((s) => s.id));
    if (dialect === 'sqlite' || dialect === 'turso') {
      assertEquals(store.statements.length, 4);
      assertEquals(store.statements[1].startsWith('CREATE TRIGGER users__trg'), true);
      assertEquals(store.statements[1].endsWith('END'), true);
    }
    assertEquals((await port.verifyNoDrift(target)).changedSpaces, []);
  }

  // Reject mixed dialects on one target and PG-only policies on non-PG targets.
  const mysqlUsers = defineDbSpace('users', { dialect: 'mysql', schema: {}, migrations: [base] });
  const pgSales = defineDbSpace('sales', {
    dialect: 'postgres',
    schema: {},
    dependsOn: ['users'],
    migrations: [second],
  });
  const errMixed = assertThrows(() => setup([mysqlUsers, pgSales]), DbError);
  assertEquals(errMixed.code, 'db.capability.unsupported');
  const errExt = assertThrows(
    () =>
      createMigrationPort({
        target,
        store: new MemoryMigrationStore(),
        spaces: [mysqlUsers],
        approvedExtensions: [vector],
      }),
    DbError,
  );
  assertEquals(errExt.code, 'db.capability.unsupported');
});

Deno.test('applyLatest serializes plan+apply under one lock, survives MySQL pending DDL window, and fails closed on crashed pending rows', async () => {
  const mysqlStep = await step('0001_init', 'CREATE TABLE app__items (id int PRIMARY KEY);');
  const mysqlSpace = defineDbSpace('app', {
    dialect: 'mysql',
    schema: {},
    migrations: [mysqlStep],
  });

  // Model MySQL's MigrationStore: commits a 'pending' row before DDL, updates to 'applied' after.
  const rows: { id: string; digest: string; status: 'pending' | 'applied'; at: string }[] = [];
  let lockChain = Promise.resolve();
  let ddlStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    ddlStarted = resolve;
  });
  let finishDdl!: () => void;
  const releaseDdl = new Promise<void>((resolve) => {
    finishDdl = resolve;
  });
  let leaveCrashedPending = false;

  const inspect = () => {
    const hasPending = rows.some((r) => r.status === 'pending');
    return Promise.resolve({
      catalogDigest: (rows.length ? (hasPending ? 'b' : 'a') : '0').repeat(64),
      matchesSchema: !hasPending,
      journal: rows.map((r) => ({
        id: r.id,
        digest: r.digest,
        appliedAt: r.status === 'pending' ? 'pending' : r.at,
      })),
    });
  };

  const mysqlLikeStore = {
    target: 'main',
    inspect,
    extension: () => Promise.resolve(undefined),
    withLock<T>(
      work: (session: Parameters<Parameters<typeof store.withLock>[0]>[0]) => Promise<T>,
    ): Promise<T> {
      const prev = lockChain;
      let unlock!: () => void;
      lockChain = new Promise<void>((resolve) => {
        unlock = resolve;
      });
      return (async () => {
        await prev;
        try {
          return await work({
            inspect,
            extension: () => Promise.resolve(undefined),
            install: () => Promise.resolve(),
            async commit(s) {
              const row: { id: string; digest: string; status: 'pending' | 'applied'; at: string } =
                {
                  id: s.id,
                  digest: s.digest,
                  status: 'pending',
                  at: '',
                };
              rows.push(row);
              ddlStarted();
              await releaseDdl;
              if (leaveCrashedPending) {
                throw new DbError('db.tx.unknown_commit_outcome', { target: 'main' });
              }
              row.status = 'applied';
              row.at = new Date().toISOString();
            },
          });
        } finally {
          unlock();
        }
      })();
    },
  };
  const store = new MemoryMigrationStore();

  // 1. Concurrent caller B starts while A is mid-DDL (row is 'pending' in DB).
  //    Because applyLatest acquires the lock BEFORE reviewing, B blocks until A commits
  //    and then cleanly observes 0 pending migrations without hitting stale_plan.
  const portA = createMigrationPort({
    target: 'main',
    store: mysqlLikeStore,
    spaces: [mysqlSpace],
  });
  const portB = createMigrationPort({
    target: 'main',
    store: mysqlLikeStore,
    spaces: [mysqlSpace],
  });
  const runA = portA.applyLatest('main');
  await started;
  const runB = portB.applyLatest('main');
  finishDdl();
  const [resA, resB] = await Promise.all([runA, runB]);
  assertEquals(resA.applied, ['app__.0001_init']);
  assertEquals(resB.applied, []);

  // 2. If a prior migrator CRASHED leaving a 'pending' row after releasing the lock,
  //    applyLatest MUST still fail closed with db.migration.stale_plan.
  rows.length = 0;
  leaveCrashedPending = true;
  const portCrashed = createMigrationPort({
    target: 'main',
    store: mysqlLikeStore,
    spaces: [mysqlSpace],
  });
  await assertRejects(
    () => portCrashed.applyLatest('main'),
    DbError,
    'unknown_commit_outcome',
  );
  // Same port refuses subsequent applyLatest while uncertain.
  await assertRejects(() => portCrashed.applyLatest('main'), DbError, 'stale_plan');
  // Fresh port entering after lock release ALSO fails closed on the unresolved 'pending' row.
  const portAfterCrash = createMigrationPort({
    target: 'main',
    store: mysqlLikeStore,
    spaces: [mysqlSpace],
  });
  await assertRejects(() => portAfterCrash.applyLatest('main'), DbError, 'stale_plan');

  // 3. Pre-approved apply(plan) remains strict even while applyLatest is available.
  const { port: strictPort, store: memStore } = setup();
  const approved = await strictPort.plan(target);
  const firstLatest = await strictPort.applyLatest(target);
  assertEquals(firstLatest.applied, approved.migrations.map((m) => m.id));
  await assertRejects(() => strictPort.apply(approved), DbError, 'stale_plan');
  assertEquals(memStore.writes.length, 3);
});

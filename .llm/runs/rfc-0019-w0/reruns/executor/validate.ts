import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';

// Independent transcript oracle. Never derive requirements from the adapter's event counters.
const start = (tenant: string) => [
  "SELECT pg_backend_pid() AS pid, current_user, coalesce(current_setting('netscript.tenant_id',true),'') AS tenant",
  'BEGIN',
  'SET LOCAL ROLE netscript_app_tenant',
  "SELECT set_config('netscript.tenant_id','tenant-sentinel-" + tenant + "',true)",
];
const read = 'select "id" from "parity"."items" order by "parity"."items"."id"';
const lookup = 'select "id" from "parity"."items" where "parity"."items"."id" = $1';
const insert = 'insert into "parity"."items" ("id", "tenant") values ($1, $2)';
const duplicate = 'insert into "parity"."deferred_key" ("id") values ($1)';
const block = 'SELECT pg_advisory_xact_lock(19019)';
const borrower = [...start('B'), read, read, 'COMMIT'];
const idle = { waiting: 0, used: 0, idle: 1 };
const nestedSql = [
  ...start('A'),
  insert,
  'SAVEPOINT w0_1',
  insert,
  'SAVEPOINT w0_2',
  insert,
  'ROLLBACK TO SAVEPOINT w0_2',
  'RELEASE SAVEPOINT w0_2',
  read,
  'RELEASE SAVEPOINT w0_1',
  'SAVEPOINT w0_1',
  insert,
  insert,
  'ERROR 23505',
  'STATEMENT ' + insert,
  'ROLLBACK TO SAVEPOINT w0_1',
  'RELEASE SAVEPOINT w0_1',
  read,
  'COMMIT',
];
export function validate(observation: unknown): number {
  let count = 0;
  function refusal(operation: string) {
    count++;
    return { operation, code: 'db.tx.context_mismatch', serverBytes: 0 };
  }
  const results = ['native', 'effect'].map((driver) => {
    const native = driver === 'native';
    const control = {
      transaction: native ? ['begin read write', 'commit'] : ['BEGIN', 'COMMIT'],
      escaped: ['SELECT 1'],
      builder: ['select 1 from (values (1)) as sample(n)'],
      denial: ['ERROR 42501', 'STATEMENT SELECT id FROM parity.items ORDER BY id'],
    };
    const api = ['handle', 'db', 'raw', 'builder', 'write', 'prepared', 'extracted'];
    if (!native) api.push('deferred');
    const stale = (stage: string) => api.map((op) => refusal(stage + '.' + op));
    const attempts = [
      'parent-suspended',
      'sealed-2',
      'grandchild-closed',
      'sealed-1',
      'child-closed',
      'same-depth',
      'sealed-1',
      'sibling-closed',
      'sealed-0',
      'after-return',
      'tenant-B',
    ].flatMap(stale);
    if (!native) attempts.push(refusal('tenant-B.fork'));
    const nested = {
      depths: [0, 1, 2, 1],
      answer: { result: [1, 20, 21], outer: [1, 20, 21], tag: 'typed result' },
      owner: nestedSql,
      other: [[2], [2]],
      borrower,
      durable: [20, 21],
      attempts,
      retired: [false, false],
      same: true,
    };
    const indexes = Array.from({ length: 104 }, (_, i) => i);
    const sql = indexes.flatMap((i) => [...start(i % 2 ? 'B' : 'A'), lookup, lookup, 'COMMIT']);
    const cycles = {
      visible: indexes.map((i) => [[1 + i % 2], []]),
      attempts: indexes.slice(1).map((i) => refusal(i + '.placeholder')),
      connections: 1,
      callbacks: 104,
      discarded: 0,
      commands: sql.length,
      sqlSha256: createHash('sha256').update(JSON.stringify(sql)).digest('hex'),
      idle,
    };
    const modes = [
      'cancel',
      'abandon',
      ...native ? [] : ['interrupt'],
      'constraint',
      'lost-commit',
      'lost-rollback',
    ];
    const trials = modes.map((mode) => {
      const blocked = ['cancel', 'abandon', 'interrupt'].includes(mode);
      const unique = mode === 'constraint', lost = mode === 'lost-commit';
      const terminal = lost ? 'COMMIT' : 'ROLLBACK';
      const outcome = {
        code: blocked
          ? 'AbortError'
          : unique
          ? 'db.constraint.unique'
          : lost
          ? 'db.tx.unknown_commit_outcome'
          : 'db.connection.unavailable',
        retryable: mode === 'lost-rollback',
        state: unique ? '23505' : null,
      };
      const end = blocked
        ? [block, 'ERROR 57014: canceling statement due to user request', 'STATEMENT ' + block]
        : unique
        ? [duplicate, 'COMMIT', 'ERROR 23505', 'STATEMENT COMMIT']
        : [terminal];
      return {
        mode,
        blocked,
        queued: { waiting: 1, used: 1, idle: 0 },
        calls: 1,
        borrowers: 1,
        outcome,
        withheld: mode.startsWith('lost-') ? terminal + ' / idle' : null,
        retired: [true, false],
        replacement: true,
        backendGone: true,
        visible: [[2], [2]],
        durable: lost ? [30] : [],
        ownerSql: [...start('A'), insert, read, ...end],
        borrowerSql: borrower,
        steps: Array.from({ length: blocked || unique ? 5 : 4 }, () => ['dispatch', 'settled'])
          .flat(),
        attempts: [
          ...blocked ? [refusal('concurrent.builder')] : [],
          ...['sealed', 'after-return', 'tenant-B'].flatMap(stale),
        ],
        idle,
      };
    });
    return { driver, control, nested, cycles, trials };
  });
  assert.deepEqual(observation, { server: '18.6', results });
  return count;
}

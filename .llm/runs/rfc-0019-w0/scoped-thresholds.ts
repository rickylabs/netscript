// Independent expected protocol and state. Also reapply every sealed executor assertion.
import { strict as assert } from 'node:assert';
import { validate } from './reruns/executor/validate.ts';
const start = (tenant: string) => [
  "SELECT pg_backend_pid() AS pid, current_user, coalesce(current_setting('netscript.tenant_id',true),'') AS tenant",
  'BEGIN',
  'SET LOCAL ROLE netscript_app_tenant',
  "SELECT set_config('netscript.tenant_id','tenant-sentinel-" + tenant + "',true)",
];
const read = 'select "id" from "parity"."items" order by "parity"."items"."id"';
const insert = 'insert into "parity"."items" ("id", "tenant") values ($1, $2)';
const borrower = [...start('B'), read, 'COMMIT'];
const cancelled = { code: 'AbortError', retryable: false, state: null };
const unknown = { code: 'db.tx.unknown_commit_outcome', retryable: false, state: null };

function expected(native: boolean) {
  const queue = ['abort', 'timeout', ...native ? ['end-reject'] : []].map((mode) => {
    const replaced = mode === 'end-reject';
    return {
      mode,
      queued: { waiting: 1, used: 1, idle: 0 },
      refusal: replaced
        ? null
        : mode === 'abort'
        ? cancelled
        : { code: 'db.connection.timeout', retryable: true, state: null },
      serverBytes: 0,
      first: replaced ? cancelled : [1],
      second: [2],
      calls: 1,
      replaced,
      ends: replaced ? 1 : 0,
      retired: [replaced, false],
      transcript: replaced
        ? [[...start('A'), read], borrower]
        : [[...start('A'), read, 'COMMIT', ...borrower]],
      idle: { waiting: 0, used: 0, idle: 1 },
    };
  });
  const names = [
    'foreign-handle',
    'mixed-driver',
    'foreign-port',
    'same-frame-query',
    'same-frame-nesting',
    'sibling-while-active',
    'parent-while-active',
    ...native ? [] : ['fork-while-suspended'],
    'caught-constraint',
    'child-after-exit',
    ...native ? [] : ['fork-after-exit'],
  ];
  const scopes = {
    calls: 0,
    result: {
      caught: { code: 'db.constraint.unique', retryable: false, state: '23505' },
      visible: [1],
    },
    refusals: names.map((name) => ({ name, code: 'db.tx.context_mismatch', serverBytes: 0 })),
    retired: [false],
    transcript: [[
      ...start('A'),
      'SELECT pg_advisory_xact_lock(19019)',
      'SAVEPOINT w0_1',
      insert,
      insert,
      'ERROR 23505',
      'STATEMENT ' + insert,
      'ROLLBACK TO SAVEPOINT w0_1',
      'RELEASE SAVEPOINT w0_1',
      read,
      'COMMIT',
    ]],
    persisted: [],
  };
  const commits = ['ack', 'cancel', 'lost'].map((mode) => {
    const stopped = mode === 'cancel';
    const rejection = stopped
      ? ['ERROR 57014: canceling statement due to user request', 'STATEMENT COMMIT']
      : [];
    return {
      mode,
      calls: 1,
      observed: {
        state: 'active',
        wait_event_type: 'Lock',
        wait_event: 'advisory',
        query: 'COMMIT',
      },
      aborted: true,
      matched: stopped ? 1 : 0,
      result: stopped ? cancelled : mode === 'lost' ? unknown : 'committed',
      second: [2],
      replaced: true,
      retired: [true, false],
      transcript: [[...start('A'), insert, 'COMMIT', ...rejection], borrower],
      persisted: stopped ? [] : [44],
      withheld: mode === 'lost' ? 'COMMIT / idle' : null,
    };
  });
  return { queue, scopes, commits };
}

export function scoped(stdout: string): number {
  const { results, ...rest } = JSON.parse(stdout);
  assert.equal(results.length, 2);
  let refusals = 0;
  const core = results.map(({ extra, ...original }: Record<string, unknown>, i: number) => {
    const witness = expected(i === 0);
    assert.deepEqual(extra, witness);
    refusals += witness.scopes.refusals.length;
    return original;
  });
  return validate({ ...rest, results: core }) + refusals;
}

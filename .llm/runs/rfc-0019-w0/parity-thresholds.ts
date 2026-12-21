// Independent RFC 0019 line 1309 oracle. The only variable field is each
// queued borrower's elapsed time. Validate it before normalizing for replay.
import { strict as assert } from 'node:assert';

const session = { role: 'tenant_runtime', tenant: '' };
const queued = { waiting: 1, used: 1, idle: 0 };
const cancelled = { code: 'AbortError', retryable: false, state: null };
const unavailable = { code: 'db.connection.unavailable', retryable: true, state: null };
const tenants = ['tenant-sentinel-A', 'tenant-sentinel-B'];
const start = (tenant: string) => [
  "SELECT pg_backend_pid() AS pid, current_user, coalesce(current_setting('netscript.tenant_id',true),'') AS tenant",
  'BEGIN',
  'SET LOCAL ROLE netscript_app_tenant',
  "SELECT set_config('netscript.tenant_id','" + tenant + "',true)",
];
const insert = 'insert into "parity"."items" ("id", "tenant") values ($1, $2)';
const read =
  `select "id", "tenant", current_user, current_setting('netscript.tenant_id') from "parity"."items" order by "parity"."items"."id"`;
const block = 'SELECT pg_advisory_xact_lock(19019)';
const row = (tenant: string, id = tenants.indexOf(tenant) + 1) => ({
  id,
  tenant,
  principal: 'netscript_app_tenant',
  setting: tenant,
});
const ok = ['db.query', 0], failed = ['db.transaction', 2];

function expected(driver: string) {
  const native = driver === 'native';
  const stale = [
    'handle',
    'db',
    'raw',
    'builder',
    'write',
    'prepared',
    'extracted',
    ...native ? [] : ['deferred'],
    'typed',
  ];
  const attempts = [
    'outside.binding',
    ...stale.map((k) => 'sealed.' + k),
    ...stale.map((k) => 'borrower.' + k),
    ...native ? [] : ['borrower.fork'],
  ].map((name) => ({ name, code: 'db.tx.context_mismatch', serverBytes: 0 }));
  const patterns = tenants.map((tenant, i) => {
    const nextTenant = tenants[1 - i];
    return {
      tenant,
      nextTenant,
      calls: 1,
      borrowers: 1,
      seen: [row(tenant), row(tenant, 42)],
      visible: [[row(nextTenant)], [row(nextTenant)]],
      observed: { state: 'active', wait_event_type: 'Lock', wait_event: 'advisory', query: block },
      queued,
      trigger: native ? 'AbortController' : 'Fiber.interrupt',
      callerAborted: native,
      signalAborted: true,
      queryOutcome: cancelled,
      outcome: cancelled,
      sessions: [session, session],
      retired: [true, false],
      replaced: true,
      liveBackends: 1,
      attempts,
      transcript: [
        [
          ...start(tenant),
          insert,
          read,
          block,
          'ERROR 57014: canceling statement due to user request',
          'STATEMENT ' + block,
        ],
        [...start(nextTenant), read, read, 'COMMIT'],
      ],
      persisted: [],
      idle: { waiting: 0, used: 0, idle: 1 },
      spans: [ok, ok, ['db.query', 2], failed, ok, ok, ['db.transaction', 0]],
    };
  });
  return {
    driver,
    denied: ['migration_owner', 'replication_reader'].map((role) => ({
      role,
      calls: 0,
      outcome: unavailable,
    })),
    thrown: {
      attempts: ['active.database', 'active.session'].map((name) => ({
        name,
        code: 'db.tx.context_mismatch',
        serverBytes: 0,
      })),
      outcome: { code: 'callback_rejected', retryable: false, state: null },
      seen: [row(tenants[0]), row(tenants[0], 41)],
      sessions: [session],
      retired: [false],
      transcript: [[...start(tenants[0]), insert, read, 'ROLLBACK']],
      persisted: [],
      spans: [ok, ok, failed],
    },
    patterns,
    invalidation: native ? null : {
      injected: 1,
      callbacks: 0,
      queued,
      outcome: cancelled,
      waiting: unavailable,
      later: unavailable,
      transcript: [[...start(tenants[0]), insert]],
      persisted: [],
    },
  };
}

export const boundary = 'transaction-port-only';
export function parity(stdout: string): { sequence: number[] }[] {
  const { results, ...meta } = JSON.parse(stdout);
  assert.deepEqual(meta, { postgres: '18.6', boundary });
  assert(Array.isArray(results) && results.length === 2);
  return results.map(({ trials, maxBorrowMs, ...observed }, index) => {
    const driver = ['native', 'effect'][index];
    assert.deepEqual(observed, expected(driver));
    assert(Array.isArray(trials) && trials.length === 100);
    const elapsed = trials.map((trial, i) => {
      const { borrowMs, ...rest } = trial;
      assert.deepEqual(rest, { pattern: i % 2 });
      assert(Number.isFinite(borrowMs) && borrowMs >= 0 && borrowMs < 2000);
      return borrowMs;
    });
    assert.equal(maxBorrowMs, Math.max(...elapsed));
    return { ...observed, sequence: trials.map((t) => t.pattern) };
  });
}

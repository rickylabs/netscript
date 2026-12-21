// Deliberately independent of the adapter and log reader. No optional stages, substitute
// SQLSTATEs, aggregate counters or success flags can replace server and borrower observations.
import { strict as assert } from 'node:assert';
const state =
  "SELECT pg_backend_pid() AS pid, current_user, coalesce(current_setting('netscript.tenant_id',true),'') AS tenant";
const ids = 'select "id" from "parity"."items" order by "parity"."items"."id"';
const append = 'insert into "parity"."items" ("id", "tenant") values ($1, $2)';
const wait = 'SELECT pg_advisory_xact_lock(19019)';
const modes = ['commit', 'rollback', 'reject', 'escape', 'cancel', 'lost-rollback', 'lost-commit'];
function start(tenant: string) {
  return [
    state,
    'BEGIN',
    'SET LOCAL ROLE netscript_app_tenant',
    "SELECT set_config('netscript.tenant_id','tenant-sentinel-" + tenant + "',true)",
    'SELECT 1',
    ids,
  ];
}
export function validate(observation: unknown): number {
  let count = 0;
  const results = ['native', 'effect'].map((driver) => {
    const native = driver === 'native';
    const control = {
      transaction: native ? ['begin read write', 'commit'] : ['BEGIN', 'COMMIT'],
      escaped: ['SELECT 1'],
      builder: ['select 1 from (values (1)) as sample(n)'],
      denial: ['ERROR 42501', 'STATEMENT SELECT id FROM parity.items ORDER BY id'],
    };
    const outcomes = [
      'commit',
      'rollback',
      'rejected',
      'db.tx.context_mismatch',
      native ? 'aborted' : 'interrupted',
      'db.connection.unavailable',
      'db.tx.unknown_commit_outcome',
    ];
    const trials = modes.map((mode, index) => {
      const committed = mode === 'commit' || mode === 'lost-commit';
      const terminal = committed ? 'COMMIT' : 'ROLLBACK';
      const blocked = mode === 'cancel';
      const lost = mode.startsWith('lost-');
      const discard = blocked || lost;
      const cancellation = blocked
        ? [wait, 'ERROR 57014: canceling statement due to user request', 'STATEMENT ' + wait]
        : [];
      const id = 100 + index;
      const attempts = [];
      for (const stage of ['before-terminal', 'before-release', 'after-return', 'tenant-B']) {
        for (const key of ['ping', 'ids', 'append', 'wait']) {
          for (
            const access of native ? ['handle', 'extracted'] : ['handle', 'extracted', 'deferred']
          ) {
            attempts.push({
              stage,
              operation: access + '.' + key,
              code: 'db.tx.context_mismatch',
              serverBytes: 0,
            });
            count++;
          }
        }
      }
      return {
        mode,
        ownerCalls: 1,
        borrowerCalls: 1,
        blocked,
        withheld: lost ? terminal + ' / idle' : null,
        result: { outcome: outcomes[index], retryable: mode === 'lost-rollback', discard },
        retired: discard,
        replacement: discard,
        healthy: { outcome: 'commit', retryable: false, discard: false },
        visible: [[1], [1, id], [2], [2]],
        persisted: committed ? [id] : [],
        ownerSql: [...start('A'), append, ids, ...cancellation, terminal],
        borrowerSql: [...start('B'), ids, 'COMMIT'],
        attempts,
      };
    });
    return { driver, control, trials };
  });
  assert.deepEqual(observation, { server: '18.6', results });
  return count;
}

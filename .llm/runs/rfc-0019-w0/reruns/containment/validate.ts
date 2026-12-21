// Independent oracle for the complete observed SQL order, including transaction control.
// A denial is a SQL event. It can only occur in the deliberately unguarded control.
import { strict as assert } from 'node:assert';
const ids = 'SELECT id FROM parity.items ORDER BY id';
const state =
  "SELECT current_user, coalesce(current_setting('netscript.tenant_id',true),'') AS tenant";
const modes = ['commit', 'rollback', 'reject', 'cancel'];
export function validate(observed: unknown): number {
  let count = 0;
  const results = ['native', 'effect'].map((driver) => {
    const native = driver === 'native';
    const begin = native ? 'begin read write' : 'BEGIN',
      commit = native ? 'commit' : 'COMMIT',
      rollback = native ? 'rollback' : 'ROLLBACK';
    const setup = [
      begin,
      'SET LOCAL ROLE netscript_app_tenant',
      "SELECT set_config('netscript.tenant_id',$1,true)",
      'SELECT 1',
      ids,
    ];
    const operations = [
      'handle.ping',
      'handle.ids',
      'extracted.ping',
      'extracted.ids',
      'extracted.append',
    ];
    if (!native) operations.push('deferred.ping', 'deferred.ids', 'deferred.append');
    const trials = modes.map((mode, index) => {
      const stages = ['before-release', 'after-return', 'other-tenant'];
      if (native && mode === 'cancel') stages.unshift('abort-signal');
      const attempts = stages.flatMap((stage) =>
        operations.map((operation) => ({
          stage,
          operation,
          code: 'db.tx.context_mismatch',
          serverBytes: 0,
        }))
      );
      count += attempts.length;
      const initial = native ? [1] : [1, 100];
      const first = native ? 100 : 200;
      if (index > 0) initial.push(first);
      return {
        mode,
        owner: [
          ...setup,
          'INSERT INTO parity.items(id,tenant) VALUES ($1,$2)',
          ids,
          state,
          index === 0 ? commit : rollback,
        ],
        borrower: [...setup, ids, state, commit],
        reset: [state],
        visible: [
          { tenant: 'A', ids: initial },
          { tenant: 'A', ids: [...initial, first + index] },
          { tenant: 'B', ids: [2] },
          { tenant: 'B', ids: [2] },
        ],
        persisted: native ? [100] : [100, 200],
        attempts,
        used: 0,
      };
    });
    return {
      driver,
      connections: 1,
      rawTx: [begin, commit],
      rawPing: ['SELECT 1'],
      rawDenied: ['ERROR 42501', 'DENIED ' + ids],
      trials,
    };
  });
  assert.deepEqual(observed, { server: '18.6', results });
  return count;
}

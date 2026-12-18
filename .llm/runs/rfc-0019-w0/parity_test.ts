import { strict as assert } from 'node:assert';
import { dir } from './evidence.ts';
import { boundary, parity } from './parity-thresholds.ts';
import { effect, transactionIssues } from './thresholds.ts';
import { policy, raw } from './verify-receipt.ts';

const key = Deno.readTextFileSync(dir + '/current.sha256').trim();
const receipt = JSON.parse(Deno.readTextFileSync(dir + '/reruns/' + key + '.json'));
const output = (id: string) => raw(receipt.commands[id]).stdout;
const runs = {
  effect: output('effect'),
  scoped: output('scoped'),
  transactions: output('transactions'),
};
const [stock, defended] = runs.effect.split('\n').filter((line) => line.startsWith('{'));

Deno.test('only a complete suite can measure transaction-port-only, stock escapes remain mandatory controls', () => {
  assert.equal(policy.transactionBoundary, boundary);
  assert.equal(policy.rawTransactions, 'forbidden');
  assert.equal(transactionIssues('transactions-only', runs).length, 2);
  // This tests the transaction portion only. The other commands and PLAN-EVAL
  // remain mandatory in the receipt verifier.
  assert.deepEqual(transactionIssues('full', runs), []);
  assert.throws(() => transactionIssues('waived', runs));
  for (const scope of ['transactions-only', 'full']) {
    for (const id of Object.keys(runs)) {
      assert.throws(() => transactionIssues(scope, { ...runs, [id]: '' }));
    }
    for (const line of [stock, defended]) {
      assert.throws(() =>
        transactionIssues(scope, { ...runs, effect: runs.effect.replace(line, '') })
      );
    }
    for (const index of [0, 1]) {
      const record = JSON.parse(stock);
      record.results[index].raw.usable = 0;
      record.results[index].raw.closed = 102;
      assert.throws(() =>
        transactionIssues(scope, {
          ...runs,
          effect: runs.effect.replace(stock, JSON.stringify(record)),
        })
      );
    }
  }
  assert.throws(() => effect(runs.effect.replace('2 passed', '1 passed')));
  assert.throws(() => effect(runs.effect + '\n' + defended));
});

Deno.test('both defended paths require every interrupted checkout, clean rollback, spans and server witness', () => {
  assert.deepEqual(parity(defended).map((x) => x.sequence.length), [100, 100]);
  for (const i of [0, 1]) {
    for (
      const change of [
        'direct',
        'missing',
        'stale',
        'late',
        'negative',
        'wrong-max',
        'repeat',
        'extra',
        'ordinary',
        'principal',
        'rollback',
        'committed',
        'pending',
        'deadline',
        'wrong-signal',
        'success',
        'retry',
        'escaped',
        'sql',
        'denial',
        'same-pid',
        'still-live',
        'in-use',
        'leaked-span',
        'error-status',
        'active',
        'typed',
        'misbind',
        'read-after',
        'replayed',
        'overhead',
        'wrong-user',
        ...i === 1 ? ['fork', 'invalidated', 'waiting', 'later'] : [],
      ]
    ) {
      const copy = JSON.parse(defended);
      const driver = copy.results[i], row = driver.patterns[1];
      switch (change) {
        case 'direct':
          driver.thrown.attempts.pop();
          break;
        case 'missing':
          driver.trials.pop();
          break;
        case 'stale':
          row.sessions[1].tenant = row.tenant;
          break;
        case 'late':
          driver.trials[99].borrowMs = driver.maxBorrowMs = 2000;
          break;
        case 'negative':
          driver.trials[1].borrowMs = -1;
          break;
        case 'wrong-max':
          driver.maxBorrowMs++;
          break;
        case 'repeat':
          driver.trials[76].pattern = 1;
          break;
        case 'extra':
          driver.patterns.push(row);
          break;
        case 'ordinary':
          row.transcript[0].push('COMMIT');
          break;
        case 'principal':
          driver.denied.pop();
          break;
        case 'rollback':
          driver.thrown.transcript[0].pop();
          break;
        case 'committed':
          row.persisted.push({ id: 42 });
          break;
        case 'pending':
          row.queued.waiting = 0;
          break;
        case 'deadline':
          row.transcript[0][7] = 'ERROR 57014: canceling statement due to statement timeout';
          break;
        case 'wrong-signal':
          row.callerAborted = !row.callerAborted;
          break;
        case 'success':
          row.queryOutcome = null;
          break;
        case 'retry':
          row.outcome.retryable = true;
          break;
        case 'escaped':
          row.attempts.splice(2, 1);
          break;
        case 'sql':
          row.attempts[1].serverBytes++;
          break;
        case 'denial':
          row.attempts[2].code = '42501';
          break;
        case 'same-pid':
          row.replaced = false;
          break;
        case 'still-live':
          row.liveBackends++;
          break;
        case 'in-use':
          row.idle.used++;
          break;
        case 'leaked-span':
          row.spans[0].push('SELECT tenant-sentinel-A');
          break;
        case 'error-status':
          row.spans[2][1] = 0;
          break;
        case 'active':
          row.observed.wait_event = null;
          break;
        case 'typed':
          row.seen[0].id = String(row.seen[0].id);
          break;
        case 'misbind':
          row.visible[0][0].setting = row.tenant;
          break;
        case 'read-after':
          row.visible[1] = row.seen;
          break;
        case 'replayed':
          row.calls++;
          break;
        case 'overhead':
          row.transcript[1].shift();
          break;
        case 'wrong-user':
          row.sessions[0].role = 'migration_owner';
          break;
        case 'fork':
          row.attempts.pop();
          break;
        case 'invalidated':
          driver.invalidation.injected = 0;
          break;
        case 'waiting':
          driver.invalidation.waiting = null;
          break;
        case 'later':
          driver.invalidation.callbacks = 1;
          break;
        default:
          throw new Error(change);
      }
      assert.throws(() => parity(JSON.stringify(copy)), change);
    }
  }
});

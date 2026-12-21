import { strict as assert } from 'node:assert';
import { validate } from './validate.ts';

Deno.test('reject altered raw controls, terminal semantics, escapes, nested or pool evidence', () => {
  const dir = new URL('./observations/', import.meta.url);
  const files = [...Deno.readDirSync(dir)].filter((f) =>
    f.isFile && /^[a-f0-9]{64}\.json$/.test(f.name)
  );
  assert.equal(files.length, 1);
  const { observation } = JSON.parse(Deno.readTextFileSync(new URL(files[0].name, dir)));
  assert.equal(validate(observation), 626);
  for (const index of [0, 1]) {
    for (
      const mutation of [
        'raw',
        'builder',
        'denial',
        'missing',
        'unjoined',
        'concurrent',
        'local',
        'sql',
        'abort',
        'retry',
        'drain',
        'locked',
        'timeout',
        'waiting',
        'reused',
        'disposed',
        'borrower',
        'replay',
        'state',
        'unknown',
        'ack',
        'committed',
        'release',
        'nested',
        'sibling',
        'stale',
        'cycles',
        'digest',
        'rls',
        'prepared',
      ]
    ) {
      const candidate = structuredClone(observation);
      const { control, nested, cycles, trials } = candidate.results[index];
      const cancel = trials[0],
        abandon = trials[1],
        constraint = trials.at(-3),
        lost = trials.at(-2);
      switch (mutation) {
        case 'raw':
          control.escaped = [];
          break;
        case 'builder':
          control.builder = [];
          break;
        case 'denial':
          control.denial = [];
          break;
        case 'missing':
          trials.pop();
          break;
        case 'unjoined':
          abandon.retired[0] = false;
          break;
        case 'concurrent':
          abandon.attempts.shift();
          break;
        case 'local':
          cancel.attempts[0].code = '42501';
          break;
        case 'sql':
          cancel.attempts[0].serverBytes = 1;
          break;
        case 'abort':
          cancel.ownerSql.push('ROLLBACK');
          break;
        case 'retry':
          cancel.outcome.retryable = true;
          break;
        case 'drain':
          abandon.steps.pop();
          break;
        case 'locked':
          cancel.blocked = false;
          break;
        case 'timeout':
          cancel.ownerSql[7] = 'ERROR 57014: canceling statement due to statement timeout';
          break;
        case 'waiting':
          cancel.queued.waiting = 0;
          break;
        case 'reused':
          cancel.replacement = false;
          break;
        case 'disposed':
          cancel.backendGone = false;
          break;
        case 'borrower':
          lost.borrowerSql.push('SELECT 1');
          break;
        case 'replay':
          lost.calls = 2;
          break;
        case 'state':
          constraint.outcome.state = null;
          break;
        case 'unknown':
          constraint.outcome = lost.outcome;
          break;
        case 'ack':
          lost.withheld = null;
          break;
        case 'committed':
          lost.durable = [];
          break;
        case 'release':
          lost.idle.used = 1;
          break;
        case 'nested':
          nested.owner.splice(9, 1);
          break;
        case 'sibling':
          nested.durable.push(23);
          break;
        case 'stale':
          nested.attempts.pop();
          break;
        case 'cycles':
          cycles.visible.pop();
          break;
        case 'digest':
          cycles.sqlSha256 = '';
          break;
        case 'rls':
          cycles.visible[1][1] = [1];
          break;
        case 'prepared':
          cycles.attempts.pop();
          break;
      }
      assert.throws(() => validate(candidate), mutation);
    }
  }
});

import { strict as assert } from 'node:assert';
import { validate } from './validate.ts';

Deno.test('reject incomplete, misclassified or contaminated observations for either driver', () => {
  const dir = new URL('./observations/', import.meta.url);
  const files = [...Deno.readDirSync(dir)].filter((file) =>
    file.isFile && /^[a-f\d]{64}\.json$/.test(file.name)
  );
  assert.equal(files.length, 1);
  const { observation } = JSON.parse(Deno.readTextFileSync(new URL(files[0].name, dir)));
  assert.equal(validate(observation), 560);
  for (const index of [0, 1]) {
    for (
      const mutation of [
        'missing',
        'builder',
        'raw',
        'denial',
        'dropped',
        'late-sql',
        'server-bytes',
        'owner',
        'borrower',
        'tenant',
        'idle',
        'active',
        'wrong-error',
        'reused',
        'alive',
        'replay',
        'retry',
        'rollback',
        'unknown',
        'duplicate',
      ]
    ) {
      const candidate = structuredClone(observation);
      const { control, trials } = candidate.results[index];
      const cancel = trials[4], rollback = trials[5], commit = trials[6];
      switch (mutation) {
        case 'missing':
          trials.pop();
          break;
        case 'builder':
          control.builder = [];
          break;
        case 'raw':
          control.escaped = [];
          break;
        case 'denial':
          cancel.attempts[0].code = '42501';
          break;
        case 'dropped':
          cancel.attempts.pop();
          break;
        case 'late-sql':
          cancel.borrowerSql.splice(5, 0, 'SELECT 1');
          break;
        case 'server-bytes':
          cancel.attempts[0].serverBytes = 1;
          break;
        case 'owner':
          cancel.ownerSql.pop();
          break;
        case 'borrower':
          commit.healthy.outcome = 'aborted';
          break;
        case 'tenant':
          rollback.visible[3].push(1);
          break;
        case 'idle':
          rollback.withheld = null;
          break;
        case 'active':
          cancel.blocked = false;
          break;
        case 'wrong-error':
          cancel.ownerSql[9] = 'ERROR 57014: canceling statement due to statement timeout';
          break;
        case 'reused':
          cancel.replacement = false;
          break;
        case 'alive':
          rollback.retired = false;
          break;
        case 'replay':
          commit.ownerCalls++;
          break;
        case 'retry':
          commit.result.retryable = true;
          break;
        case 'rollback':
          rollback.persisted = [105];
          break;
        case 'unknown':
          commit.result.outcome = 'commit';
          break;
        case 'duplicate':
          commit.persisted.push(106);
          break;
      }
      assert.throws(() => validate(candidate), mutation);
    }
  }
});

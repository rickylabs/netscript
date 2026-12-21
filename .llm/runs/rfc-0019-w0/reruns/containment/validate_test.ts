import { strict as assert } from 'node:assert';
import { validate } from './validate.ts';
Deno.test('reject missing observations, late SQL, mistaken denials and broken borrower state', () => {
  const dir = new URL('./observations/', import.meta.url);
  const files = [...Deno.readDirSync(dir)].filter((f) =>
    f.isFile && /^[a-f\d]{64}\.json$/.test(f.name)
  );
  assert(files.length);
  for (const file of files) {
    const { observation } = JSON.parse(Deno.readTextFileSync(new URL(file.name, dir)));
    assert.equal(validate(observation), 161);
    for (const driver of [0, 1]) {
      for (
        const change of [
          'bytes',
          'missing',
          'raw',
          'denial',
          'statement',
          'reused',
          'tenant',
          'release',
          'rollback',
          'leak',
        ]
      ) {
        const candidate = structuredClone(observation);
        const result = candidate.results[driver], trial = result.trials.at(-1);
        switch (change) {
          case 'bytes':
            trial.attempts[0].serverBytes = 1;
            break;
          case 'missing':
            trial.attempts.pop();
            break;
          case 'raw':
            result.rawDenied = [];
            break;
          case 'denial':
            trial.attempts[0].code = '42501';
            break;
          case 'statement':
            trial.borrower.splice(4, 0, 'SELECT 1');
            break;
          case 'reused':
            result.connections = 2;
            break;
          case 'tenant':
            trial.visible.at(-1).ids.push(1);
            break;
          case 'release':
            trial.attempts[0].stage = 'after-return';
            break;
          case 'rollback':
            trial.persisted.push(103);
            break;
          case 'leak':
            trial.used = 1;
            break;
        }
        assert.throws(() => validate(candidate));
      }
    }
  }
});

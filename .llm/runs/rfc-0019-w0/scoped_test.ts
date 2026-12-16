import { strict as assert } from 'node:assert';
import { commands, deferredCommands } from './commands.ts';
import { dir, sha } from './evidence.ts';
import { dependencies, previous } from './provenance.ts';
import { scoped } from './thresholds.ts';
import { coverage, raw } from './verify-receipt.ts';

const read = (key: string) => JSON.parse(Deno.readTextFileSync(dir + '/reruns/' + key + '.json'));
const current = read(Deno.readTextFileSync(dir + '/current.sha256').trim());

Deno.test('partial capture refuses a substituted archive, missing command, coverage promotion or input drift', () => {
  const rows = current.commands;
  const old = read(previous);
  assert.equal(current.previous, previous);
  assert.equal(current.status, 'blocked');
  coverage(current.scope, current.pending, rows);
  assert.throws(() => coverage('full', [], rows));
  assert.throws(() => coverage(current.scope, [], rows));
  assert.throws(() =>
    coverage(current.scope, deferredCommands, { ...rows, dto: old.commands.dto })
  );
  for (const id of ['effect', 'transactions', 'scoped']) {
    assert.throws(() => coverage(current.scope, deferredCommands, { ...rows, [id]: null }));
    const record = raw(rows[id]);
    assert.equal(record.exit, 0);
    assert.equal(record.revision, current.revision);
    assert.equal(record.tree, current.tree);
    assert.deepEqual(record.argv, ['deno', ...commands[id]]);
    assert.equal(record.dependencyDigest, dependencies(id, current.inputs));
    assert.notEqual(record.dependencyDigest, dependencies(id, old.inputs));
    for (
      const name of [
        'fixtures/scoped/port.ts',
        'fixtures/scoped/parity.ts',
        'fixtures/scoped/telemetry.ts',
        'parity-thresholds.ts',
        'fixtures/studio/boot.sh',
        'fixtures/studio/policy.mjs',
        'fixtures/scoped/boundaries.ts',
        'reruns/executor/validate.ts',
        'reruns/lifetime/witness.ts',
        'fixtures/deno.lock',
      ]
    ) {
      const path = dir + '/' + name;
      assert(current.inputs[path]);
      assert.notEqual(
        record.dependencyDigest,
        dependencies(id, { ...current.inputs, [path]: sha('drift') }),
      );
    }
  }
});

Deno.test('scoped gate rejects missing controls, queue, terminal, nested, fork and retirement drift', () => {
  const text = raw(current.commands.scoped).stdout;
  assert.equal(scoped(text), 646);
  for (const i of [0, 1]) {
    const cases = [
      'raw',
      'builder',
      'concurrent',
      'prior',
      'cycles',
      'checkout',
      'timeout',
      'wrong-pid',
      'late-sql',
      'missing',
      'dirty',
      'foreign',
      'nested',
      'constraint',
      'lost',
      'inactive',
      'cancel',
      'known',
      'replay',
      'retry',
      ...i === 0 ? ['quarantine', 'wedged'] : ['suspension', 'exit'],
    ];
    for (const change of cases) {
      const record = JSON.parse(text);
      const row = record.results[i], { queue, scopes, commits } = row.extra;
      switch (change) {
        case 'raw':
          row.control.escaped = [];
          break;
        case 'builder':
          row.control.builder = [];
          break;
        case 'concurrent':
          scopes.refusals.splice(3, 1);
          break;
        case 'prior':
          row.trials.pop();
          break;
        case 'cycles':
          row.cycles.commands = 0;
          break;
        case 'checkout':
          queue[0].queued.waiting = 0;
          break;
        case 'timeout':
          queue[1].refusal.code = 'db.connection.unavailable';
          break;
        case 'wrong-pid':
          queue[0].replaced = true;
          break;
        case 'late-sql':
          queue[0].serverBytes = 1;
          break;
        case 'missing':
          delete row.extra;
          break;
        case 'dirty':
          scopes.persisted = [33];
          break;
        case 'foreign':
          scopes.refusals.shift();
          break;
        case 'nested':
          scopes.transcript[0].splice(5, 1);
          break;
        case 'constraint':
          scopes.result.caught.state = null;
          break;
        case 'lost':
          commits[2].withheld = null;
          break;
        case 'inactive':
          commits[0].observed.state = 'idle';
          break;
        case 'cancel':
          commits[1].transcript[0].pop();
          break;
        case 'known':
          commits[0].persisted = [];
          break;
        case 'replay':
          commits[0].calls = 2;
          break;
        case 'retry':
          commits[2].result.retryable = true;
          break;
        case 'quarantine':
          queue[2].ends = 0;
          break;
        case 'wedged':
          queue[2].idle.waiting = 1;
          break;
        case 'suspension':
          scopes.refusals = scopes.refusals.filter((r: { name: string }) =>
            r.name !== 'fork-while-suspended'
          );
          break;
        case 'exit':
          scopes.refusals.pop();
          break;
      }
      assert.throws(() => scoped(JSON.stringify(record)), change);
    }
  }
});

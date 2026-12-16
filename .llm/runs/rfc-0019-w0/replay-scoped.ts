import { strict as assert } from 'node:assert';
import { commands } from './commands.ts';
import { dir, run, sha } from './evidence.ts';
import { clean } from './provenance.ts';
import { digest } from './baseline.ts';
import { scoped } from './thresholds.ts';
import { raw, verify } from './verify-receipt.ts';

const head = clean();
const key = Deno.readTextFileSync(dir + '/current.sha256').trim();
digest(key);
const text = Deno.readTextFileSync(dir + '/reruns/' + key + '.json');
assert.equal(sha(text), key);
const blockers = verify(text);
const receipt = JSON.parse(text);
const saved = raw(receipt.commands.scoped);
const replay = run('deno', commands.scoped);
assert.equal(replay.exit, 0, replay.stderr);
assert.equal(replay.stderr, '');
assert.equal(replay.stdout, saved.stdout);
assert.equal(clean(), head);
console.log(
  JSON.stringify({ key, revision: receipt.revision, refusals: scoped(replay.stdout), blockers }),
);

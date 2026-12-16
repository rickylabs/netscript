// Supply the NDJSON emitted by capture.ts. The verifier independently checks all observations
// once committed. Assembly never marks a receipt approved or modifies the historical snapshot.
import { strict as assert } from 'node:assert';
import { commands } from './commands.ts';
import { base, companion, dir, pinnedMain, sha } from './evidence.ts';
import { clean, dependencies, inputs, original, tree } from './provenance.ts';
import { policy, raw } from './verify-receipt.ts';
import * as check from './thresholds.ts';
const revision = clean(true), snapshot = inputs(revision);
const captured: Record<string, string | null> = { studio: null };
const records = Deno.readTextFileSync(Deno.args[0]).trim().split('\n');
for (const line of records) {
  const { id, hash } = JSON.parse(line);
  assert(Object.hasOwn(commands, id) && !captured[id]);
  const result = raw(hash);
  assert.equal(result.revision, revision);
  assert.equal(result.dependencyDigest, dependencies(id, snapshot));
  assert.deepEqual(result.argv, ['deno', ...commands[id]]);
  if (id !== 'upstreams') assert.equal(result.exit, 0);
  captured[id] = hash;
}
assert.deepEqual(Object.keys(captured).sort(), Object.keys(commands).sort());
const upstreams = raw(captured.upstreams!);
const missing = check.upstreams(
  upstreams.stdout,
  revision,
  tree(revision),
  Deno.env.get('W0_PRIVATE'),
  upstreams.originMain,
  Deno.env.get('W0_COMPANION'),
);
assert.equal(upstreams.exit, missing.length ? 1 : 0);
missing.push(...check.effect(raw(captured.effect!).stdout));
const studio = captured.studio ? JSON.parse(raw(captured.studio).stdout).postgres : 'pending';
const receipt = JSON.stringify(
  {
    schema: 'rfc0019.w0.v2',
    original,
    status: missing.length || !captured.studio ? 'blocked' : 'measured',
    base,
    originMain: upstreams.originMain,
    pinnedMain,
    companion,
    revision,
    tree: tree(revision),
    policy,
    dto: check.dto(raw(captured.dto!).stdout),
    studio,
    commands: captured,
    inputs: snapshot,
  },
  null,
  2,
) + '\n';
const digest = sha(receipt);
Deno.mkdirSync(dir + '/reruns', { recursive: true });
Deno.writeTextFileSync(dir + '/reruns/' + digest + '.json', receipt, { createNew: true });
Deno.writeTextFileSync(dir + '/current.sha256', digest + '\n');
console.log(digest);

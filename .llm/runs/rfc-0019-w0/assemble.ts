// Supply the NDJSON emitted by capture.ts. The verifier independently checks all observations
// once committed. Assembly never marks a receipt approved or modifies the historical snapshot.
import { strict as assert } from 'node:assert';
import { commands, deferredCommands } from './commands.ts';
import { base, companion, dir, pinnedMain, sha } from './evidence.ts';
import { clean, dependencies, inputs, original, previous, tree } from './provenance.ts';
import { coverage, policy, raw } from './verify-receipt.ts';
import * as check from './thresholds.ts';
import { checkIntegration } from './graph.ts';
const revision = clean(true);
checkIntegration(revision);
const snapshot = inputs(revision);
assert(Deno.args.length === 1 || Deno.args.length === 2 && Deno.args[1] === '--transactions-only');
const partial = Deno.args.length === 2;
const scope = partial ? 'transactions-only' : 'full';
const pending = partial ? deferredCommands : [];
const captured: Record<string, string | null> = { studio: null };
for (const id of pending) captured[id] = null;
const gitTree = tree(revision);
const records = Deno.readTextFileSync(Deno.args[0]).trim().split('\n');
for (const line of records) {
  const { id, hash } = JSON.parse(line);
  assert(Object.hasOwn(commands, id) && !pending.includes(id) && !captured[id]);
  const result = raw(hash);
  assert.equal(result.revision, revision);
  assert.equal(result.tree, gitTree);
  assert.equal(result.deno, '2.9.8');
  assert(Number.isFinite(Date.parse(result.time)));
  assert.equal(result.dependencyDigest, dependencies(id, snapshot));
  assert.deepEqual(result.argv, ['deno', ...commands[id]]);
  if (id !== 'upstreams') assert.equal(result.exit, 0);
  captured[id] = hash;
}
coverage(scope, pending, captured);
const scoped = raw(captured.scoped!);
assert.equal(scoped.stderr, '');
const missing = check.transactionIssues(scope, {
  effect: raw(captured.effect!).stdout,
  transactions: raw(captured.transactions!).stdout,
  scoped: scoped.stdout,
});
const originMain = scoped.originMain;
for (const hash of Object.values(captured)) {
  if (hash) assert.equal(raw(hash).originMain, originMain);
}
if (!partial) {
  assert.match(raw(captured.docs!).stdout, /docs=[1-9]\d* broken-links=0 broken-anchors=0\b/);
  check.mssql(raw(captured.mssql!).stdout);
  check.graph(raw(captured.graph!).stdout);
  if (captured.studio) check.studio(raw(captured.studio).stdout);
  const upstreams = raw(captured.upstreams!);
  check.localTransactions(upstreams.stdout);
  const unresolved = check.upstreams(
    upstreams.stdout,
    revision,
    gitTree,
    Deno.env.get('W0_PRIVATE'),
    originMain,
    Deno.env.get('W0_COMPANION'),
  );
  assert.equal(upstreams.exit, unresolved.length ? 1 : 0);
  missing.push(...unresolved);
}
const studio = captured.studio ? JSON.parse(raw(captured.studio).stdout).postgres : 'pending';
const receipt = JSON.stringify(
  {
    schema: 'rfc0019.w0.v3',
    previous,
    scope,
    pending,
    original,
    status: missing.length || !captured.studio ? 'blocked' : 'measured',
    base,
    originMain,
    pinnedMain,
    companion,
    revision,
    tree: tree(revision),
    policy,
    dto: partial ? 'pending' : check.dto(raw(captured.dto!).stdout),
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

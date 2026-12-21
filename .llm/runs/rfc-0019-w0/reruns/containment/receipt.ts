// Independent supplemental evidence. Never update the main receipt, selector or W0 status.
import { strict as assert } from 'node:assert';
import { dir, hashFile, run, sha } from '../../evidence.ts';
import { ancestor, clean, committed, git, tree } from '../../provenance.ts';
import { digest, revision } from '../../baseline.ts';
import { validate } from './validate.ts';

const parent = '0b631fc846eaab68124c23dac0dadb90891e3d97';
const current = '03c38cd0eecb8866e4a0728f8a7149884c3514ab407524f8ecb3ce5252c08ce4';
const root = dir + '/reruns/containment';
const output = root + '/observations';
const cwd = dir + '/fixtures';
const args = ['run', '--frozen', '--config', 'deno.json', '-A', '../reruns/containment/probe.ts'];

function inputs(source: string, head: string) {
  revision(source);
  ancestor(source, head);
  assert.equal(git('rev-list', '--parents', '-n', '1', source), source + ' ' + parent);
  git('diff', '--exit-code', parent, source, '--', '.', ':(exclude)' + root + '/**');
  git('diff', '--exit-code', source, head, '--', '.', ':(exclude)' + output + '/**');
  const receipt = dir + '/reruns/' + current + '.json';
  assert.equal(Deno.readTextFileSync(dir + '/current.sha256').trim(), current);
  assert.equal(hashFile(receipt), current);
  const original = JSON.parse(Deno.readTextFileSync(receipt));
  assert.equal(original.status, 'blocked');
  const control = original.commands.effect;
  digest(control);
  const raw = dir + '/raw/' + control + '.json';
  assert.equal(hashFile(raw), control);
  const paths = [
    ...git('ls-tree', '-r', '--name-only', source, '--', root).split('\n'),
    ...['deno.json', 'deno.lock', 'postgres.ts', 'effect/three-principal.sql'].map((p) =>
      cwd + '/' + p
    ),
    ...['current.sha256', 'baseline.ts', 'commands.ts', 'evidence.ts', 'provenance.ts'].map((p) =>
      dir + '/' + p
    ),
    receipt,
    raw,
  ];
  const hashes = Object.fromEntries(
    paths.sort().map((p) => {
      assert(!p.startsWith(output + '/') && Deno.lstatSync(p).isFile);
      const hash = hashFile(p);
      committed(source, p, hash);
      return [p, hash];
    }),
  );
  return {
    source,
    tree: tree(source),
    parent,
    current,
    hashes,
    cwd,
    argv: ['deno', ...args],
    deno: '2.9.8',
    status: 'supplement-only',
  };
}
function measure(head: string) {
  assert.equal(Deno.version.deno, '2.9.8');
  const result = run('deno', args, cwd);
  assert.equal(result.exit, 0, result.stderr);
  assert.equal(clean(), head);
  const observation = JSON.parse(result.stdout);
  validate(observation);
  assert.equal(JSON.stringify(observation), result.stdout);
  return { exit: result.exit, observation, stdoutSha256: sha(result.stdout) };
}
const [action, key] = Deno.args;
const head = clean();
if (action === 'capture') {
  assert(!key);
  const metadata = inputs(head, head);
  const measured = measure(head);
  assert.deepEqual(inputs(head, head), metadata);
  const text = JSON.stringify({ metadata, ...measured }) + '\n';
  const hash = sha(text);
  Deno.mkdirSync(output, { recursive: true });
  Deno.writeTextFileSync(output + '/' + hash + '.json', text, { createNew: true });
  console.log(JSON.stringify({ source: head, hash, refusals: validate(measured.observation) }));
} else {
  assert(
    action === 'verify' || action === 'replay',
    'use capture, verify <sha256> or replay <sha256>',
  );
  digest(key);
  const path = output + '/' + key + '.json';
  assert(Deno.lstatSync(path).isFile);
  assert.equal(hashFile(path), key);
  committed(head, path, key);
  const record = JSON.parse(Deno.readTextFileSync(path));
  const metadata = inputs(record.metadata.source, head);
  assert.deepEqual(record.metadata, metadata);
  const refusals = validate(record.observation);
  assert.equal(record.exit, 0);
  assert.equal(sha(JSON.stringify(record.observation)), record.stdoutSha256);
  if (action === 'replay') assert.deepEqual(record, { metadata, ...measure(head) });
  console.log(
    JSON.stringify({
      action,
      source: metadata.source,
      hash: key,
      refusals,
      status: metadata.status,
    }),
  );
}

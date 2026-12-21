// Independent W0 supplement. No selector, active receipt or verdict changes.
import { strict as assert } from 'node:assert';
import { dirname, isAbsolute, join } from 'node:path';
import { dir, hashFile, run, sha } from '../../evidence.ts';
import { ancestor, clean, committed, git, tree } from '../../provenance.ts';
import { digest, revision } from '../../baseline.ts';
import { validate } from './validate.ts';

const parent = 'df9126988ab20cdd51e49931180545fc2a0aa1c4';
const current = '00283c4decf1c6ffcabf25881e787c73da675ec65cf7fb446a5c36389ca8b084';
const prior = '4386b6e8b0fee7b66b5b4eb5731572257b39259c883e89b4fe4535c03f6759d5';
const lifetime = dir + '/reruns/lifetime';
const previous = 'ebee7f79e5b80ed1621bd35227254be05dd95f4f6155a0e721d9ca43ddd93fcd';
const root = dir + '/reruns/executor';
const output = root + '/observations';
const cwd = dir + '/fixtures';
const args = [
  'run',
  '--quiet',
  '--config',
  'deno.json',
  '--node-modules-dir=none',
  '--cached-only',
  '--frozen',
  '-A',
  '../reruns/executor/probe.ts',
];

function inputs(source: string, head: string) {
  revision(source);
  ancestor(source, head);
  assert.equal(git('rev-list', '--parents', '-n', '1', source), source + ' ' + parent);
  git('diff', '--exit-code', parent, source, '--', '.', ':(exclude)' + root + '/**');
  const receipt = dir + '/reruns/' + current + '.json';
  assert.equal(Deno.readTextFileSync(dir + '/current.sha256').trim(), current);
  assert.equal(hashFile(receipt), current);
  const original = JSON.parse(Deno.readTextFileSync(receipt));
  assert.equal(original.status, 'blocked');
  const controls = ['effect', 'transactions'].map((name) => {
    const key = original.commands[name];
    digest(key);
    const path = dir + '/raw/' + key + '.json';
    assert.equal(hashFile(path), key);
    return path;
  });
  const earlier = dir + '/reruns/containment/observations/' + prior + '.json';
  assert.equal(hashFile(earlier), prior);
  const retained = lifetime + '/observations/' + previous + '.json';
  assert.equal(hashFile(retained), previous);
  const paths = [
    retained,
    ...['witness.ts', 'fault.ts', 'scope.ts', 'driver.ts'].map((p) => lifetime + '/' + p),
    ...git('ls-tree', '-r', '--name-only', source, '--', root).split('\n'),
    ...['deno.json', 'deno.lock', 'postgres.ts', 'effect/three-principal.sql'].map((p) =>
      cwd + '/' + p
    ),
    ...['current.sha256', 'baseline.ts', 'commands.ts', 'evidence.ts', 'provenance.ts'].map((p) =>
      dir + '/' + p
    ),
    receipt,
    earlier,
    ...controls,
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

function measure(metadata: ReturnType<typeof inputs>, head: string) {
  assert.equal(Deno.version.deno, metadata.deno);
  const dir = Deno.env.get('TMPDIR');
  assert(dir && isAbsolute(dir), 'set TMPDIR to a private temporary filesystem');
  const temp = Deno.makeTempDirSync({ dir, prefix: 'w0-executor-' });
  try {
    // The child sees only committed inputs. No checkout node_modules or untracked config.
    for (const [path, hash] of Object.entries(metadata.hashes)) {
      if (
        !path.startsWith(cwd + '/') && !path.startsWith(root + '/') &&
        !(path.startsWith(lifetime + '/') && path.endsWith('.ts'))
      ) continue;
      const dest = join(temp, path);
      Deno.mkdirSync(dirname(dest), { recursive: true });
      Deno.copyFileSync(path, dest);
      assert.equal(hashFile(dest), hash);
    }
    const result = run('deno', args, join(temp, cwd));
    assert.equal(result.exit, 0, result.stderr);
    assert.equal(result.stderr, '');
    const observation = JSON.parse(result.stdout);
    validate(observation);
    assert.equal(JSON.stringify(observation), result.stdout);
    assert.equal(clean(), head);
    assert.deepEqual(inputs(metadata.source, head), metadata);
    return { exit: result.exit, observation, stdoutSha256: sha(result.stdout) };
  } finally {
    Deno.removeSync(temp, { recursive: true });
  }
}
const [action, key] = Deno.args;
const head = clean();
if (action === 'capture') {
  assert.equal(Deno.args.length, 1);
  const metadata = inputs(head, head);
  const measured = measure(metadata, head);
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
  assert.equal(Deno.args.length, 2);
  digest(key);
  const path = output + '/' + key + '.json';
  assert(Deno.lstatSync(path).isFile);
  assert.equal(hashFile(path), key);
  committed(head, path, key);
  const text = Deno.readTextFileSync(path);
  const record = JSON.parse(text);
  const metadata = inputs(record.metadata.source, head);
  assert.equal(git('rev-list', '--parents', '-n', '1', head), head + ' ' + metadata.source);
  assert.equal(git('diff', '--name-status', metadata.source, head), 'A\t' + path);
  assert.deepEqual(record.metadata, metadata);
  const refusals = validate(record.observation);
  const expected = {
    metadata,
    exit: 0,
    observation: record.observation,
    stdoutSha256: sha(JSON.stringify(record.observation)),
  };
  assert.equal(text, JSON.stringify(expected) + '\n');
  if (action === 'replay') assert.deepEqual(record, { metadata, ...measure(metadata, head) });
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

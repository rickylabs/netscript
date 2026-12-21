// A receipt is evidence about Git objects, never an authority for the identity of those objects.
import { strict as assert } from 'node:assert';
import { revision } from './baseline.ts';
import { commands, sealedSources } from './commands.ts';
import { base, checked, dir, hashFile, pinnedMain, sha } from './evidence.ts';

const beforeParity = '067939f501a2357795b6d78495af0734054d9528';
const ordinary = '59406a7145cd83c8888d833b02cc39c6a7dd5ca683e56b69ec35fad57d7ba1de';
export const beforeScoped = '8d6d6d0f092ecc69d8fe00a2507341459b2775b6';
export const previous = '00283c4decf1c6ffcabf25881e787c73da675ec65cf7fb446a5c36389ca8b084';
export const historical = '258b23c8c149250a85c3b3a4499434d525908923';
export const original = 'ce8f3c552e8620c5a55414505894536574ee253d6bf1720dcc26d0db3a68dd4c';
export const git = (...args: string[]): string => checked('git', ['--no-replace-objects', ...args]);
export function ancestor(from: string, to: string): void {
  revision(from);
  revision(to);
  git('merge-base', '--is-ancestor', from, to);
}
export function tree(commit: string): string {
  revision(commit);
  assert.equal(git('rev-parse', '--verify', commit + '^{commit}'), commit);
  return git('rev-parse', commit + '^{tree}');
}
export function committed(
  commit: string,
  path: string,
  hash: string,
  root: string = Deno.cwd(),
): void {
  revision(commit);
  const data = new Deno.Command('git', {
    args: ['--no-replace-objects', 'cat-file', 'blob', commit + ':' + path],
    cwd: root,
  }).outputSync();
  assert(data.success, 'missing Git input ' + path);
  assert.equal(sha(data.stdout), hash, 'Git input mismatch ' + path);
}
export function clean(capturing = false): string {
  const dirty = git(
    'status',
    '--porcelain=v1',
    '--untracked-files=all',
    '--ignore-submodules=none',
  );
  for (const entry of dirty.split('\n').filter(Boolean)) {
    const raw = entry.slice(('?? ' + dir + '/raw/').length);
    assert(
      capturing && entry.startsWith('?? ' + dir + '/raw/') && /^[a-f0-9]{64}\.json$/.test(raw) &&
        Deno.lstatSync(dir + '/raw/' + raw).isFile &&
        hashFile(dir + '/raw/' + raw) === raw.slice(0, 64),
      'dirty checkout: ' + entry,
    );
  }
  assert(!/^[a-zS] /m.test(git('ls-files', '-v')), 'dirty check cannot trust hidden index entries');
  return git('rev-parse', 'HEAD');
}
export function trusted(commit: string, head: string): void {
  ancestor(pinnedMain, base);
  ancestor(base, historical);
  ancestor(historical, commit);
  ancestor(commit, head);
}
// Git tree IDs bind the full workspace (including new members and subpaths) without walking
// node_modules. Omit other runs, raw output, the selector and receipts to avoid a hash cycle.
export function inputs(commit: string): Record<string, string> {
  revision(commit);
  const except = (path: string, name: string) =>
    git('ls-tree', commit + (path ? ':' + path : '')).split('\n').filter((row) =>
      !row.endsWith('\t' + name)
    );
  const workspace = sha(JSON.stringify([except('', '.llm'), except('.llm', 'runs')]));
  const files = git('ls-tree', '-r', '--name-only', commit, '--', dir).split('\n').filter((p) =>
    !['raw/', 'reruns/', 'current.sha256'].some((prefix) => p.startsWith(dir + '/' + prefix))
  );
  const tracked = [
    ...files,
    dir + '/reruns/deno.json',
    ...sealedSources.map((name) => dir + '/reruns/' + name),
    'deno.json',
    'deno.lock',
    '.github/toolchain.env',
    'rfcs/0019-drizzle-v1-database-architecture.md',
    'docs/architecture/doctrine/06-archetypes.md',
    'docs/architecture/doctrine/10-codebase-verdict-and-handoff.md',
    '.llm/harness/debt/arch-debt.md',
  ];
  ancestor(beforeScoped, commit);
  git(
    'diff',
    '--exit-code',
    '--no-ext-diff',
    '--no-textconv',
    beforeScoped,
    commit,
    '--',
    ...['executor', 'containment', 'lifetime'].map((name) => dir + '/reruns/' + name),
  );
  const snapshot = {
    workspace,
    ...Object.fromEntries(tracked.sort().map((p) => [p, hashFile(p)])),
  };
  // Confirm exact bytes even when a Git filter normalizes changes in the index.
  for (const [p, h] of Object.entries(snapshot)) if (p !== 'workspace') committed(commit, p, h);
  return snapshot;
}
// Every command depends on workspace policy, tools, lockfiles and local fixture sources.
// A conservative common closure intentionally invalidates all probes on any input change.
export function dependencies(id: string, snapshot: Record<string, string>): string {
  assert(Object.hasOwn(commands, id));
  return sha(
    JSON.stringify([
      id,
      commands[id],
      Object.entries(snapshot).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
    ]),
  );
}
export function equivalent(commit: string, head: string): void {
  trusted(commit, head);
  git(
    'diff',
    '--exit-code',
    '--no-ext-diff',
    '--no-textconv',
    commit,
    head,
    '--',
    '.',
    ':(exclude).llm/runs/**',
  );
  // The run is inside the excluded directory. Compare its inputs independently of the workspace.
  git(
    'diff',
    '--exit-code',
    '--no-ext-diff',
    '--no-textconv',
    commit,
    head,
    '--',
    dir,
    ':(exclude)' + dir + '/raw/**',
    ':(exclude)' + dir + '/reruns/**',
    ':(exclude)' + dir + '/current.sha256',
  );
}
export function evaluated(commit: string, id: string, head: string): void {
  equivalent(commit, head);
  assert.equal(tree(commit), id, 'evaluated Git tree mismatch');
}
export function checkHistory(head?: string): void {
  // Keep the ordinary-borrow snapshot and its raw evidence immutable. They
  // cannot substitute for the new cancellation run on the defended port.
  const archive = dir + '/reruns/' + ordinary + '.json';
  assert.equal(hashFile(archive), ordinary);
  const prior = JSON.parse(Deno.readTextFileSync(archive));
  assert.equal(prior.status, 'blocked');
  if (head) {
    ancestor(beforeParity, head);
    committed(beforeParity, archive, ordinary);
    committed(head, archive, ordinary);
  }
  for (const key of Object.values<string>(prior.commands).filter(Boolean)) {
    const file = dir + '/raw/' + key + '.json';
    assert.equal(hashFile(file), key);
    if (head) {
      committed(beforeParity, file, key);
      committed(head, file, key);
    }
  }
  const path = dir + '/verification-receipt.json';
  assert.equal(hashFile(path), original);
  const r = JSON.parse(Deno.readTextFileSync(path));
  assert.equal(r.status, 'blocked');
  for (const hash of Object.values<string>(r.commands).filter(Boolean)) {
    assert.equal(hashFile(dir + '/raw/' + hash + '.json'), hash);
  }
  if (!head) return;
  trusted(historical, head);
  committed(historical, path, original);
  for (const [p, hash] of Object.entries<string>(r.inputs)) committed(historical, p, hash);
  for (const [rev, id] of Object.entries(r.evaluated)) {
    ancestor(base, rev);
    ancestor(rev, historical);
    assert.equal(tree(rev), id);
  }
  for (
    const file of git('ls-tree', '-r', '--name-only', historical, '--', dir + '/raw').split('\n')
  ) {
    const hash = file.split('/').at(-1)!.slice(0, -5);
    assert.equal(hashFile(file), hash);
    committed(historical, file, hash);
  }
}

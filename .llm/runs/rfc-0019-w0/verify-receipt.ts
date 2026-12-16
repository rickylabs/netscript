// Read-only. Raw observations, candidate review and private evidence are distinct gates.
import { strict as assert } from 'node:assert';
import { digest, revision } from './baseline.ts';
import { commands } from './commands.ts';
import { base, companion, dir, hashFile, pinnedMain, sha } from './evidence.ts';
import * as check from './thresholds.ts';

import {
  ancestor,
  checkHistory,
  clean,
  committed,
  dependencies,
  equivalent,
  evaluated,
  git,
  inputs,
  original,
} from './provenance.ts';
export const policy: Record<string, unknown> = {
  branch: 'next-drizzle-v1',
  target: 'next',
  drizzle: '1.0.0-rc.6',
  kit: '1.0.0-rc.6',
  stable: false,
  effect: 'standalone-preview',
  mixed: 'db.tx.context_mismatch',
  mssql: 'QB/joins',
  cdc: 'durable-delivery-before-ack',
  cache: 'generation-fence',
  transaction: 'sequential-bound',
  sqlite: 'node-sqlite',
  turso: 'native/serverless',
  pglite: 'gated',
  pulseHttp: 'disabled',
  bun: 'gated',
  auth: 'QB-conformance-W7',
  alpha: '0.1.0-alpha.1',
  rc: '0.1.0-rc.1',
};
export function raw(
  hash: string,
): {
  revision: string;
  dependencyDigest: string;
  originMain: string;
  tree: string;
  argv: string[];
  time: string;
  deno: string;
  exit: number;
  stdout: string;
  stderr: string;
} {
  digest(hash);
  const path = dir + '/raw/' + hash + '.json';
  assert(Deno.lstatSync(path).isFile);
  assert.equal(hashFile(path), hash, 'raw artifact hash mismatch');
  return JSON.parse(Deno.readTextFileSync(path));
}
export function verify(
  text: string,
  store?: string,
  reviewText?: string,
  companionRoot?: string,
): string[] {
  const r = JSON.parse(text);
  if (r.schema === 'rfc0019.w0.v1') assert.equal(sha(text), original);
  else assert.equal(hashFile(dir + '/reruns/' + sha(text) + '.json'), sha(text));
  const canRun = Deno.permissions.querySync({ name: 'run', command: 'git' }).state === 'granted';
  const head = canRun ? clean() : undefined;
  checkHistory(head);
  if (r.schema === 'rfc0019.w0.v1') {
    return [
      'historical blocked receipt only, no command dependency digests',
      ...(!head ? ['Git verification requires --allow-run=git'] : []),
    ];
  }
  assert.equal(r.schema, 'rfc0019.w0.v2');
  assert.equal(r.original, original);
  const filename = dir + '/reruns/' + sha(text) + '.json';

  revision(r.revision);
  revision(r.originMain);
  revision(r.tree);
  if (head) {
    evaluated(r.revision, r.tree, head);
    ancestor(base, r.originMain);
    ancestor(r.originMain, git('rev-parse', 'origin/main'));
    committed(head, filename, sha(text));
    assert.deepEqual(r.inputs, inputs(head), 'input or research digest mismatch');
  } else {
    digest(r.inputs.workspace);
    for (const [p, h] of Object.entries(r.inputs)) {
      if (p !== 'workspace') assert.equal(hashFile(p), h, p);
    }
  }
  assert.equal(r.base, base);

  assert.equal(r.pinnedMain, pinnedMain);
  assert.equal(r.companion, companion);

  assert.deepEqual(r.policy, policy, 'missing or changed W0 decision');
  assert.deepEqual(Object.keys(r.commands).sort(), Object.keys(commands).sort());
  const issues: string[] = [];
  for (const [id, args] of Object.entries(commands)) {
    const hash = r.commands[id];
    if (id === 'studio' && hash === null) {
      issues.push('Studio offline matrix and PostgreSQL fallback');
      continue;
    }
    const run = raw(hash);
    revision(run.revision);
    revision(run.tree);
    assert.equal(run.revision, r.revision);
    assert.equal(run.tree, r.tree);
    assert.equal(run.originMain, r.originMain);
    assert.equal(run.dependencyDigest, dependencies(id, r.inputs), id + ' dependency mismatch');
    if (head) committed(head, dir + '/raw/' + hash + '.json', hash);
    assert.equal(run.deno, '2.9.8');
    assert(Number.isFinite(Date.parse(run.time)));
    assert.deepEqual(run.argv, ['deno', ...args], id + ' command');
    assert(typeof run.stderr === 'string' && typeof run.stdout === 'string' && run.stdout.trim());
    if (id === 'upstreams') {
      const missing = check.upstreams(
        run.stdout,
        run.revision,
        run.tree,
        store,
        r.originMain,
        companionRoot,
      );
      assert.equal(run.exit, missing.length ? 1 : 0);
      issues.push(...missing);
      continue;
    }
    assert.equal(run.exit, 0, id + ' exit');
    switch (id) {
      case 'docs':
        assert.match(run.stdout, /docs=[1-9]\d* broken-links=0 broken-anchors=0\b/);
        break;
      case 'dto':
        assert.equal(check.dto(run.stdout), r.dto);
        break;
      case 'effect':
        issues.push(...check.effect(run.stdout));
        break;
      case 'transactions':
        check.transactions(run.stdout);
        break;
      case 'graph':
        check.graph(run.stdout);
        break;
      case 'mssql':
        check.mssql(run.stdout);
        break;
      case 'studio':
        check.studio(run.stdout);
        assert.equal(r.studio, JSON.parse(run.stdout).postgres);
        break;
      default:
        throw new Error('unhandled gate ' + id);
    }
  }
  if (r.commands.studio === null) assert.equal(r.studio, 'pending');
  assert.equal(r.status, issues.length ? 'blocked' : 'measured');
  if (!head) issues.push('Git verification requires --allow-run=git');
  if (!reviewText) issues.push('independent PLAN-EVAL on this receipt');
  else {
    const review = JSON.parse(reviewText);
    assert.equal(r.status, 'measured', 'cannot approve a blocked run');
    assert.equal(review.receipt, sha(text));
    assert.equal(review.plan, r.inputs[dir + '/research.md']);
    assert.equal(review.phase, 'PLAN-EVAL');
    assert.equal(review.verdict, 'APPROVED');
    assert.equal(review.base, base);
    assert(head, 'Git verification requires --allow-run=git');
    revision(review.reviewedCommit);
    ancestor(r.revision, review.reviewedCommit);
    equivalent(review.reviewedCommit, head);
    committed(review.reviewedCommit, filename, review.receipt);
    for (const hash of Object.values<string>(r.commands)) {
      if (hash) committed(review.reviewedCommit, dir + '/raw/' + hash + '.json', hash);
    }
    assert.equal(review.doctrineAccepted, true);
    assert.equal(review.orderAccepted, true);
    assert.equal(review.unresolved, 0);
    independent(review.author, review.reviewer);
    digest(review.report);
    const report = dir + '/raw/' + review.report + '.md';
    assert.equal(hashFile(report), review.report);
    committed(head, report, review.report);
    const content = Deno.readTextFileSync(report);
    for (
      const marker of [
        review.reviewer,
        review.reviewedCommit,
        review.receipt,
        'PLAN-EVAL',
        'APPROVED',
      ]
    ) assert(content.includes(marker));
  }
  return issues;
}
export function independent(author: unknown, reviewer: unknown): void {
  assert(typeof author === 'string' && author.trim());
  assert(typeof reviewer === 'string' && reviewer.trim());
  assert(author.trim().toLowerCase() !== reviewer.trim().toLowerCase(), 'self-review');
}
if (import.meta.main) {
  try {
    const original = Deno.readTextFileSync(dir + '/verification-receipt.json');
    const [
      attempt = Deno.readTextFileSync(dir + '/current.sha256').trim(),
      store,
      review,
      companionRoot,
    ] = Deno.args;
    let text = original;
    if (attempt !== 'original') {
      digest(attempt);
      text = Deno.readTextFileSync(dir + '/reruns/' + attempt + '.json');
      assert.equal(sha(text), attempt);
      assert.equal(JSON.parse(text).original, sha(original));
    }
    const blockers = verify(
      text,
      store,
      review && review !== '-' ? Deno.readTextFileSync(review) : undefined,
      companionRoot,
    );
    console.log(JSON.stringify({ receipt: sha(text), blockers }));
    if (blockers.length) Deno.exitCode = 1;
  } catch (e) {
    console.error('W0 rejected:', e instanceof Error ? e.message : String(e));
    Deno.exitCode = 1;
  }
}

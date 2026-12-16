// Read-only. Raw observations, candidate review and private evidence are distinct gates.
import { strict as assert } from 'node:assert';
import { digest, revision } from './baseline.ts';
import { commands } from './commands.ts';
import { base, companion, dir, hashFile, pinnedMain, sha } from './evidence.ts';
import * as check from './thresholds.ts';

const doctrine = [
  'docs/architecture/doctrine/06-archetypes.md',
  'docs/architecture/doctrine/10-codebase-verdict-and-handoff.md',
  '.llm/harness/debt/arch-debt.md',
];
export function inputs(): Record<string, string> {
  const paths = [
    ...doctrine,
    'rfcs/0019-drizzle-v1-database-architecture.md',
    dir + '/research.md',
    'deno.lock',
    'deno.json',
  ];
  function walk(path: string) {
    for (const e of Deno.readDirSync(path)) {
      if (e.name === 'node_modules') continue;
      if (path === dir && e.name !== 'fixtures' && !e.name.endsWith('.ts')) continue;
      const child = path + '/' + e.name;
      if (e.isDirectory) walk(child);
      else {
        assert(e.isFile, child);
        paths.push(child);
      }
    }
  }
  walk(dir);
  return Object.fromEntries(paths.sort().map((p) => [p, hashFile(p)]));
}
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
export function verify(text: string, store?: string, reviewText?: string): string[] {
  const r = JSON.parse(text);
  assert.equal(r.schema, 'rfc0019.w0.v1');
  assert.equal(r.base, base);
  assert.equal(r.originMain, base);
  assert.equal(r.pinnedMain, pinnedMain);
  assert.equal(r.companion, companion);
  assert.deepEqual(r.inputs, inputs(), 'input or research digest mismatch');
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
    assert.equal(r.evaluated[run.revision], run.tree);
    assert.equal(run.deno, '2.9.8');
    assert(Number.isFinite(Date.parse(run.time)));
    assert.deepEqual(run.argv, ['deno', ...args], id + ' command');
    assert(typeof run.stderr === 'string' && typeof run.stdout === 'string' && run.stdout.trim());
    if (id === 'upstreams') {
      const missing = check.upstreams(run.stdout, run.revision, run.tree, store);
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
        check.effect(run.stdout);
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
  if (!reviewText) issues.push('independent PLAN-EVAL on this receipt');
  else {
    const review = JSON.parse(reviewText);
    assert.equal(review.receipt, sha(text));
    assert.equal(review.plan, r.inputs[dir + '/research.md']);
    assert.equal(review.phase, 'PLAN-EVAL');
    assert.equal(review.verdict, 'APPROVED');
    assert.equal(review.base, base);
    revision(review.reviewedCommit);
    assert.equal(review.doctrineAccepted, true);
    assert.equal(review.orderAccepted, true);
    assert.equal(review.unresolved, 0);
    assert(
      typeof review.reviewer === 'string' && review.reviewer.trim() &&
        review.reviewer !== review.author,
    );
    assert(typeof review.author === 'string' && review.author.trim());
    digest(review.report);
    const report = dir + '/raw/' + review.report + '.md';
    assert.equal(hashFile(report), review.report);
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
if (import.meta.main) {
  try {
    const original = Deno.readTextFileSync(dir + '/verification-receipt.json');
    const [attempt, store, review] = Deno.args;
    let text = original;
    if (attempt && attempt !== 'original') {
      digest(attempt);
      text = Deno.readTextFileSync(dir + '/reruns/' + attempt + '.json');
      assert.equal(sha(text), attempt);
      assert.equal(JSON.parse(text).original, sha(original));
    }
    const blockers = verify(text, store, review ? Deno.readTextFileSync(review) : undefined);
    console.log(JSON.stringify({ receipt: sha(text), blockers }));
    if (blockers.length) Deno.exitCode = 1;
  } catch (e) {
    console.error('W0 rejected:', e instanceof Error ? e.message : String(e));
    Deno.exitCode = 1;
  }
}

// Read only. Optional archival is outside both checkouts. Screening bytes and figures stay outside acceptance.
import { strict as assert } from 'node:assert';
import { checked, companion, lane, sha } from './evidence.ts';
import { join, relative } from 'node:path';

import context from './context.json' with { type: 'json' };
import { committed } from './provenance.ts';

export type Archive = {
  companion: string;
  head: string;
  files: Record<string, string>;
  sources: Source[];
  excludedScreening: Source[];
};
type Source = { path: string; sha256: string; atSupplied: string; atHead: string; history: string };
export function validateArchive(data: Archive): void {
  assert.equal(data.companion, companion);
  assert.equal(data.head, context.head);
  assert.deepEqual(data.files, context.files);
  const records = [...data.sources, ...data.excludedScreening];
  assert.deepEqual(data.sources.map((x) => x.path), lane);
  assert.deepEqual(records.map((x) => x.path), Object.keys(context.files));
  for (const s of records) {
    assert.equal(s.sha256, (data.files as Record<string, string>)[s.path]);
    // This snapshot has no checked-in copy. A recovered source needs a separate proof.
    assert.equal(s.atSupplied, '');
    assert.equal(s.atHead, '');
    assert.equal(s.history, '');
  }
}
export function inspect(root: string, archive?: string, inspectLocal: boolean = true): Archive {
  const git = (...args: string[]) => checked('git', ['--no-replace-objects', ...args], root);
  const head = context.head;
  git('merge-base', '--is-ancestor', companion, head);
  const files: Record<string, string> = {};
  if (archive) {
    const path = Deno.realPathSync(archive);
    for (const repo of [root, Deno.cwd()]) {
      assert(relative(Deno.realPathSync(repo), path).startsWith('../'));
    }
  }
  function read(path: string) {
    assert(Object.hasOwn(context.files, path));
    const bytes = Deno.readFileSync(join(root, path));
    const digest = files[path] = sha(bytes);
    if (archive) {
      const dst = join(archive, digest);
      try {
        Deno.writeFileSync(dst, bytes, { createNew: true, mode: 0o400 });
      } catch (e) {
        if (!(e instanceof Deno.errors.AlreadyExists)) throw e;
      }
      assert.equal(sha(Deno.readFileSync(dst)), digest);
    }
    return new TextDecoder().decode(bytes);
  }
  const json = (p: string) => JSON.parse(read(p));
  const records = Object.keys(context.files).map((path) => {
    if (inspectLocal) read(path);
    else files[path] = (context.files as Record<string, string>)[path];
    assert.equal(
      files[path],
      (context.files as Record<string, string>)[path],
      'stale companion input ' + path,
    );
    for (const rev of [companion, head]) {
      if (git('ls-tree', rev, '--', path)) committed(rev, path, files[path], root);
    }
    return {
      path,
      sha256: files[path],
      atSupplied: git('ls-tree', companion, '--', path),
      atHead: git('ls-tree', head, '--', path),
      history: git('log', '-1', head, '--format=%H', '--', path),
    };
  });
  if (inspectLocal) {
    const summary = json(lane[1]);
    assert.deepEqual(summary.dx, json(lane[3]));
    assert.deepEqual(summary.features, json(lane[2]));
    const overhead = 'runs/2026-12-16-drizzle-overhead/';
    const profile = 'runs/2026-12-16-netscript-nestjs-profile/';
    const matrix = 'results/2026-12-netscript-010-spike/pg18-matrix/';
    const sums = read(overhead + 'evidence.sha256');
    for (
      const name of [
        'REPORT.md',
        'drizzle-aspire-full.json',
        'preview-aspire-full.json',
        'comparison.json',
        'claim-release-sql.json',
        'claim-draft-sql.json',
      ]
    ) {
      read(overhead + name);
      assert(sums.split('\n').includes(files[overhead + name] + '  ' + name));
    }
    read(profile + 'REPORT.md');
    [profile + 'netscript', overhead + 'drizzle', overhead + 'preview'].forEach(
      (prefix) => {
        const trace = json(prefix + '-aspire-full.json');
        assert(trace.audits > 0);
        for (const request of Object.values<{ sql: { n: number }[] }>(trace.requests)) {
          assert(request.sql.every((x) => Number.isSafeInteger(x.n) && x.n > 0));
        }
      },
    );
    const checkpoint = json(matrix + 'major-1cpu-checkpoint.json');
    const preview = json(overhead + 'comparison.json').apps['netscript-preview'];
    ['raw', 'batteries'].forEach((mode) => {
      const row = checkpoint.pending.find((x: { app: string; mode: string }) =>
        x.app === 'netscript-preview' && x.mode === mode
      );
      assert.equal(row?.counted, 1);
      const file = matrix + row.receipts[0];
      const trial = json(file);
      assert.equal(files[file], preview[mode][0].sha256);
      const checks = json(matrix + 'conformance/netscript-preview.' + mode + '.json');
      assert(checks.passed && checks.checks.every((x: { ok: boolean }) => x.ok));
      assert.equal(trial.status, 'complete');
    });
    // The claim log aggregates include BEGIN, setup, verification and ROLLBACK. They
    // do not contain parameter values and cannot establish the previous timeout.
    for (const [variant, n] of [['release', 4], ['draft', 2]] as const) {
      const rows: { n: number; q: string }[] = json(overhead + 'claim-' + variant + '-sql.json');
      const attempts = rows.find((x) => x.q === 'rollback')!.n;
      assert(Number.isSafeInteger(attempts) && attempts > 0);
      for (const q of [/^begin /, /^INSERT INTO netscript_command_receipt/]) {
        assert.equal(rows.find((x) => q.test(x.q))!.n, attempts);
      }
      assert.equal(rows.reduce((sum, row) => sum + row.n, 0), attempts * (n + 4));
    }
  }
  const data = {
    companion,
    head,
    files,
    sources: records.slice(0, lane.length),
    excludedScreening: records.slice(lane.length),
  };
  validateArchive(data);
  return data;
}
if (import.meta.main) console.log(JSON.stringify(inspect(Deno.args[0], Deno.args[1]), null, 2));

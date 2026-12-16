// Read only. Optional archival is outside both checkouts. Only derived counts and hashes are public.
import { strict as assert } from 'node:assert';
import { checked, companion, lane, sha } from './evidence.ts';
import { join, relative } from 'node:path';

export function inspect(
  root: string,
  archive?: string,
): {
  companion: string;
  head: string;
  sources: { path: string; sha256: string; atSupplied: string; atHead: string; history: string }[];
  packages: Record<string, string>;
  files: Record<string, string>;
  traces: unknown[];
  screening: unknown[];
} {
  const git = (...args: string[]) => checked('git', args, root);
  const head = git('rev-parse', 'HEAD');
  const files: Record<string, string> = {};
  if (archive) {
    const path = Deno.realPathSync(archive);
    for (const repo of [root, Deno.cwd()]) {
      assert(relative(Deno.realPathSync(repo), path).startsWith('../'));
    }
  }
  function read(path: string) {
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
  const sources = lane.map((path) => {
    read(path);
    return {
      path,
      sha256: files[path],
      atSupplied: git('ls-tree', companion, '--', path),
      atHead: git('ls-tree', head, '--', path),
      history: git('log', '-1', '--all', '--format=%H', '--', path),
    };
  });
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
  const traces = [profile + 'netscript', overhead + 'drizzle', overhead + 'preview'].map(
    (prefix) => {
      const trace = json(prefix + '-aspire-full.json');
      assert.equal(trace.audits, 4);
      return {
        app: trace.app,
        audits: trace.audits,
        statements: Object.fromEntries(
          Object.keys(trace.requests).map(
            (key) => [
              key,
              trace.requests[key].sql.reduce((n: number, x: { n: number }) => n + x.n, 0),
            ],
          ),
        ),
      };
    },
  );
  const checkpoint = json(matrix + 'major-1cpu-checkpoint.json');
  const preview = json(overhead + 'comparison.json').apps['netscript-preview'];
  const screening = ['raw', 'batteries'].map((mode) => {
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
    return {
      mode,
      checks: checks.checks.length,
      statementsAt50: checks.info.sqlStatementsPerRequestAt50Rps,
      warmupWindows: trial.warmup.length,
      driftPct: trial.warmupDriftPct,
      counted: row.counted,
    };
  });
  return { companion, head, sources, packages: summary.packages, files, traces, screening };
}
if (import.meta.main) console.log(JSON.stringify(inspect(Deno.args[0], Deno.args[1]), null, 2));

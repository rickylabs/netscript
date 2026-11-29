/**
 * Executable per-entrypoint and combined `deno doc --lint` diagnostic-identity gate.
 *
 * Unlike summary-count reports, this script compares sorted unique diagnostic identities
 * `(entrypoint, code, message, relativeFile)` (stripping volatile line numbers) against a
 * base-ref baseline so fixing one pre-existing error can never mask a newly introduced
 * diagnostic in any entrypoint or combined package run.
 *
 * Usage:
 *   # 1. Capture baseline on base commit:
 *   deno run --allow-read --allow-write --allow-run \
 *     .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/check-doc-lint-identities.ts \
 *     --root packages/fresh --snapshot .llm/tmp/fresh-doc-baseline.json
 *
 *   # 2. Verify zero newly introduced diagnostic identities (+ 0 total on new subpaths):
 *   deno run --allow-read --allow-run \
 *     .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/check-doc-lint-identities.ts \
 *     --root packages/fresh --baseline .llm/tmp/fresh-doc-baseline.json \
 *     --standalone-zero ./src/application/query-ssr/mod.ts
 */

interface DiagnosticIdentity {
  readonly entrypoint: string;
  readonly code: string;
  readonly message: string;
  readonly file: string;
}

interface Snapshot {
  readonly root: string;
  readonly entrypoints: readonly string[];
  readonly combined: readonly DiagnosticIdentity[];
  readonly perEntrypoint: Readonly<Record<string, readonly DiagnosticIdentity[]>>;
}

// deno-lint-ignore no-control-regex
const ANSI_PATTERN = /\u001b\[[0-9;]*m/g;
const ERROR_LINE = /^error\[([^\]]+)\]:\s*(.+)$/;
const LOCATION_LINE = /^\s*-->\s+(.+?):(\d+):(\d+)/;

function identityKey(d: DiagnosticIdentity): string {
  return `${d.entrypoint}\0${d.code}\0${d.file}\0${d.message}`;
}

async function findRepoRoot(absStart: string): Promise<string> {
  let cur = absStart.replaceAll('\\', '/').replace(/\/$/, '');
  while (cur.length > 1) {
    try {
      await Deno.stat(`${cur}/.git`);
      return cur;
    } catch {
      const slash = cur.lastIndexOf('/');
      if (slash <= 0) break;
      cur = cur.slice(0, slash);
    }
  }
  return absStart.replaceAll('\\', '/').replace(/\/$/, '');
}

function normalizeRelativeFile(rawPath: string, absRoot: string, absRepoRoot: string): string {
  const normalized = rawPath.replaceAll('\\', '/');
  const pkgPrefix = absRoot.replaceAll('\\', '/').replace(/\/$/, '') + '/';
  if (normalized.startsWith(pkgPrefix)) return normalized.slice(pkgPrefix.length);
  const repoPrefix = absRepoRoot.replaceAll('\\', '/').replace(/\/$/, '') + '/';
  if (normalized.startsWith(repoPrefix)) return normalized.slice(repoPrefix.length);
  return normalized;
}

function parseIdentities(
  rawOutput: string,
  entrypoint: string,
  absRoot: string,
  absRepoRoot: string,
): DiagnosticIdentity[] {
  const lines = rawOutput.replace(ANSI_PATTERN, '').split(/\r?\n/);
  const seen = new Set<string>();
  const out: DiagnosticIdentity[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(ERROR_LINE);
    if (!match) continue;
    const code = match[1].trim();
    const message = match[2].trim();
    let file = 'unknown';
    for (let scan = i + 1; scan < Math.min(i + 6, lines.length); scan += 1) {
      const loc = lines[scan].match(LOCATION_LINE);
      if (loc) {
        file = normalizeRelativeFile(loc[1].trim(), absRoot, absRepoRoot);
        break;
      }
    }
    const id: DiagnosticIdentity = { entrypoint, code, message, file };
    const key = identityKey(id);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(id);
    }
  }
  return out.sort((a, b) => identityKey(a).localeCompare(identityKey(b)));
}

async function runRawDocLint(
  cwd: string,
  entrypoints: readonly string[],
): Promise<{ readonly code: number; readonly output: string }> {
  const res = await new Deno.Command(Deno.execPath(), {
    args: ['doc', '--lint', ...entrypoints],
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const output = new TextDecoder().decode(res.stdout) + new TextDecoder().decode(res.stderr);
  return { code: res.code, output };
}

async function discoverEntrypoints(root: string): Promise<string[]> {
  const manifest = JSON.parse(await Deno.readTextFile(`${root}/deno.json`)) as {
    exports?: string | Record<string, string | { default?: string; types?: string }>;
  };
  const eps = new Set<string>();
  if (typeof manifest.exports === 'string') {
    eps.add(manifest.exports);
  } else if (manifest.exports && typeof manifest.exports === 'object') {
    for (const val of Object.values(manifest.exports)) {
      if (typeof val === 'string') eps.add(val);
      else if (val && typeof val === 'object') {
        if (val.default) eps.add(val.default);
        if (val.types) eps.add(val.types);
      }
    }
  }
  return [...eps].sort();
}

function parseArgs(args: readonly string[]): {
  root: string;
  snapshotPath?: string;
  baselinePath?: string;
  standaloneZero: string[];
} {
  let root: string | undefined;
  let snapshotPath: string | undefined;
  let baselinePath: string | undefined;
  const standaloneZero: string[] = [];

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--root') root = args[++i];
    else if (arg === '--snapshot') snapshotPath = args[++i];
    else if (arg === '--baseline') baselinePath = args[++i];
    else if (arg === '--standalone-zero') standaloneZero.push(args[++i]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!root) throw new Error('--root <package-dir> is required');
  if (!snapshotPath && !baselinePath && standaloneZero.length === 0) {
    throw new Error('Provide at least one of --snapshot, --baseline, or --standalone-zero');
  }
  return { root, snapshotPath, baselinePath, standaloneZero };
}

function parseRunIdentities(
  run: { readonly code: number; readonly output: string },
  entrypoint: string,
  absRoot: string,
  absRepoRoot: string,
): DiagnosticIdentity[] {
  const ids = parseIdentities(run.output, entrypoint, absRoot, absRepoRoot);
  if (run.code !== 0 && ids.length === 0) {
    const firstLine = run.output
      .replace(ANSI_PATTERN, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? `exit ${run.code}`;
    return [{ entrypoint, code: 'doc-lint-exec-error', message: firstLine, file: entrypoint }];
  }
  return ids;
}

async function collectSnapshot(root: string): Promise<Snapshot> {
  const absRoot = await Deno.realPath(root);
  const absRepoRoot = await findRepoRoot(absRoot);
  const entrypoints = await discoverEntrypoints(absRoot);

  const combinedRun = await runRawDocLint(absRoot, entrypoints);
  const combined = parseRunIdentities(combinedRun, '__combined__', absRoot, absRepoRoot);

  const perEntrypoint: Record<string, readonly DiagnosticIdentity[]> = {};
  for (const ep of entrypoints) {
    const run = await runRawDocLint(absRoot, [ep]);
    perEntrypoint[ep] = parseRunIdentities(run, ep, absRoot, absRepoRoot);
  }
  return { root, entrypoints, combined, perEntrypoint };
}

const opts = parseArgs(Deno.args);
const current = await collectSnapshot(opts.root);

if (opts.snapshotPath) {
  await Deno.writeTextFile(opts.snapshotPath, JSON.stringify(current, null, 2) + '\n');
  console.log(
    `Wrote doc-lint identity snapshot for ${opts.root} (${current.entrypoints.length} entrypoints, ${current.combined.length} combined unique identities) -> ${opts.snapshotPath}`,
  );
  Deno.exit(0);
}

let failures = 0;

// 1. Standalone 0-diagnostic enforcement on newly added subpaths
for (const ep of opts.standaloneZero) {
  const absRoot = await Deno.realPath(opts.root);
  const absRepoRoot = await findRepoRoot(absRoot);
  const run = await runRawDocLint(absRoot, [ep]);
  const ids = parseRunIdentities(run, ep, absRoot, absRepoRoot);
  if (run.code !== 0 || ids.length > 0) {
    failures += 1;
    console.error(`FAIL standalone-zero ${ep}: exit=${run.code}, diagnostics=${ids.length}`);
    for (const d of ids) {
      console.error(`  [${d.code}] ${d.file}: ${d.message}`);
    }
  } else {
    console.log(`PASS standalone-zero ${ep}: 0 diagnostics`);
  }
}

// 2. Per-entrypoint AND combined diagnostic-identity diff against baseline
if (opts.baselinePath) {
  const baseline = JSON.parse(await Deno.readTextFile(opts.baselinePath)) as Snapshot;
  const baselineCombined = new Set(baseline.combined.map(identityKey));
  const newCombined = current.combined.filter((d) => !baselineCombined.has(identityKey(d)));
  if (newCombined.length > 0) {
    failures += newCombined.length;
    console.error(
      `FAIL combined (${opts.root}): ${newCombined.length} new diagnostic identity(s):`,
    );
    for (const d of newCombined) {
      console.error(`  [${d.code}] ${d.file}: ${d.message}`);
    }
  }

  for (const ep of current.entrypoints) {
    const baseSet = new Set((baseline.perEntrypoint[ep] ?? []).map(identityKey));
    const newlyAdded = (current.perEntrypoint[ep] ?? []).filter((d) =>
      !baseSet.has(identityKey(d))
    );
    if (newlyAdded.length > 0) {
      failures += newlyAdded.length;
      console.error(`FAIL entrypoint ${ep}: ${newlyAdded.length} new diagnostic identity(s):`);
      for (const d of newlyAdded) {
        console.error(`  [${d.code}] ${d.file}: ${d.message}`);
      }
    }
  }
}

if (failures > 0) {
  console.error(`Doc-lint identity gate FAILED (${failures} regression(s)).`);
  Deno.exit(1);
}
console.log(
  `PASS doc-lint identity gate for ${opts.root} (${current.entrypoints.length} entrypoints, ${current.combined.length} combined unique identities, 0 new regressions).`,
);

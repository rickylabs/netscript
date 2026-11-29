/**
 * Executable declaration-level per-entrypoint and combined `deno doc --lint` diagnostic-identity gate.
 *
 * Unlike summary-count reports, this script parses raw `deno doc --lint` output into multiset
 * declaration-level identities `(entrypoint, code, file, declaration, message)` (stripping volatile
 * line numbers while preserving the affected source declaration line) and compares against a
 * base-ref baseline so:
 *   - Moving a diagnostic (such as `missing-jsdoc`) from one exported symbol to another in the SAME
 *     file exits non-zero even though the per-file and combined totals are unchanged.
 *   - Adding a second diagnostic with identical declaration text exits non-zero (multiset count).
 *   - Pure line-number shifts above an unchanged pre-existing diagnostic pass cleanly.
 *
 * Usage:
 *   # 1. Capture baseline on base commit:
 *   deno run --allow-read --allow-write --allow-run \
 *     .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/check-doc-lint-identities.ts \
 *     --root packages/fresh --snapshot .llm/tmp/fresh-doc-baseline.json
 *
 *   # 2. Verify zero newly introduced declaration-level diagnostic identities (+ 0 total on new subpaths):
 *   deno run --allow-read --allow-run \
 *     .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/check-doc-lint-identities.ts \
 *     --root packages/fresh --baseline .llm/tmp/fresh-doc-baseline.json \
 *     --standalone-zero ./src/application/query-ssr/mod.ts
 *
 *   # 3. Run built-in declaration-swap & line-shift regression self-test:
 *   deno run --allow-read --allow-write --allow-run \
 *     .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/check-doc-lint-identities.ts \
 *     --self-test
 */

interface DiagnosticIdentity {
  readonly entrypoint: string;
  readonly code: string;
  readonly message: string;
  readonly file: string;
  readonly declaration: string;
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
const SOURCE_LINE = /^\s*\d+\s*\|\s*(.+)$/;

function identityKey(d: DiagnosticIdentity): string {
  return `${d.entrypoint}\0${d.code}\0${d.file}\0${d.declaration}\0${d.message}`;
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
  const out: DiagnosticIdentity[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(ERROR_LINE);
    if (!match) continue;
    const code = match[1].trim();
    const message = match[2].trim();
    let file = 'unknown';
    let declaration = '<unknown-declaration>';
    let locIdx = -1;
    for (let scan = i + 1; scan < Math.min(i + 6, lines.length); scan += 1) {
      const loc = lines[scan].match(LOCATION_LINE);
      if (loc) {
        file = normalizeRelativeFile(loc[1].trim(), absRoot, absRepoRoot);
        locIdx = scan;
        break;
      }
    }
    if (locIdx !== -1) {
      for (let scan = locIdx + 1; scan < Math.min(locIdx + 5, lines.length); scan += 1) {
        const src = lines[scan].match(SOURCE_LINE);
        if (src) {
          declaration = src[1].trim().replace(/\s+/g, ' ');
          break;
        }
      }
    }
    out.push({ entrypoint, code, message, file, declaration });
  }
  return out.sort((a, b) => identityKey(a).localeCompare(identityKey(b)));
}

function findRegressions(
  baseline: readonly DiagnosticIdentity[],
  current: readonly DiagnosticIdentity[],
): DiagnosticIdentity[] {
  const baseCounts = new Map<string, number>();
  for (const d of baseline) {
    const k = identityKey(d);
    baseCounts.set(k, (baseCounts.get(k) ?? 0) + 1);
  }
  const regressions: DiagnosticIdentity[] = [];
  for (const d of current) {
    const k = identityKey(d);
    const remaining = baseCounts.get(k) ?? 0;
    if (remaining > 0) {
      baseCounts.set(k, remaining - 1);
    } else {
      regressions.push(d);
    }
  }
  return regressions;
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
    return [{
      entrypoint,
      code: 'doc-lint-exec-error',
      message: firstLine,
      file: entrypoint,
      declaration: '<exec-error>',
    }];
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

function evaluateBaselineDiff(baseline: Snapshot, current: Snapshot): {
  readonly combinedRegressions: readonly DiagnosticIdentity[];
  readonly entrypointRegressions: Readonly<Record<string, readonly DiagnosticIdentity[]>>;
  readonly total: number;
} {
  const combinedRegressions = findRegressions(baseline.combined, current.combined);
  const entrypointRegressions: Record<string, readonly DiagnosticIdentity[]> = {};
  let total = combinedRegressions.length;
  for (const ep of current.entrypoints) {
    const regs = findRegressions(baseline.perEntrypoint[ep] ?? [], current.perEntrypoint[ep] ?? []);
    if (regs.length > 0) {
      entrypointRegressions[ep] = regs;
      total += regs.length;
    }
  }
  return { combinedRegressions, entrypointRegressions, total };
}

async function runSelfTest(): Promise<void> {
  const tmpDir = await Deno.makeTempDir({ prefix: 'doc-lint-identities-selftest-' });
  try {
    await Deno.writeTextFile(
      `${tmpDir}/deno.json`,
      JSON.stringify(
        {
          name: '@test/doc-lint-selftest',
          version: '0.0.1',
          lock: false,
          exports: { '.': './mod.ts', './clean': './clean.ts' },
        },
        null,
        2,
      ),
    );
    await Deno.writeTextFile(
      `${tmpDir}/clean.ts`,
      `/** Documented clean helper. */\nexport function cleanHelper(): number { return 1; }\n`,
    );

    // Baseline: `alpha` missing JSDoc (count=1), `beta` documented
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `export function alpha(): void {}\n\n/** Documented beta. */\nexport function beta(): void {}\n`,
    );
    const baseline = await collectSnapshot(tmpDir);
    if (baseline.combined.length !== 1 || !baseline.combined[0].declaration.includes('alpha')) {
      throw new Error(`Expected baseline declaration on alpha, got: ${JSON.stringify(baseline)}`);
    }

    // Control 1: Line-number shift only (blank lines inserted above `alpha`) -> MUST PASS (0 regressions)
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `\n\n\n\n// comment shifting lines\nexport function alpha(): void {}\n\n/** Documented beta. */\nexport function beta(): void {}\n`,
    );
    const shifted = await collectSnapshot(tmpDir);
    const shiftedDiff = evaluateBaselineDiff(baseline, shifted);
    if (shiftedDiff.total !== 0) {
      throw new Error(`Line-shift control unexpectedly failed: ${JSON.stringify(shiftedDiff)}`);
    }

    // Control 2: Same-file declaration swap (`alpha` documented, `beta` now missing JSDoc; total count STILL 1!) -> MUST FAIL
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** Documented alpha. */\nexport function alpha(): void {}\n\nexport function beta(): void {}\n`,
    );
    const swapped = await collectSnapshot(tmpDir);
    if (swapped.combined.length !== 1) {
      throw new Error(`Expected swapped total count to stay 1, got ${swapped.combined.length}`);
    }
    const swappedDiff = evaluateBaselineDiff(baseline, swapped);
    if (
      swappedDiff.combinedRegressions.length !== 1 ||
      !swappedDiff.combinedRegressions[0].declaration.includes('beta') ||
      (swappedDiff.entrypointRegressions['./mod.ts']?.length ?? 0) !== 1
    ) {
      throw new Error(
        `Same-file declaration swap control failed to detect regression on beta: ${
          JSON.stringify(swappedDiff)
        }`,
      );
    }

    // Control 3: Duplicate identical declaration diagnostic in same file -> real `deno doc --lint` multiset MUST FAIL
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** First interface. */\nexport interface A {\n  readonly dup: string;\n}\n/** Second interface. */\nexport interface B {\n  /** Documented dup. */\n  readonly dup: string;\n}\n`,
    );
    const dupBase = await collectSnapshot(tmpDir);
    if (
      dupBase.combined.length !== 1 || dupBase.combined[0].declaration !== 'readonly dup: string;'
    ) {
      throw new Error(`Expected 1 baseline dup diagnostic, got: ${JSON.stringify(dupBase)}`);
    }
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** First interface. */\nexport interface A {\n  readonly dup: string;\n}\n/** Second interface. */\nexport interface B {\n  readonly dup: string;\n}\n`,
    );
    const dupHead = await collectSnapshot(tmpDir);
    const dupDiff = evaluateBaselineDiff(dupBase, dupHead);
    if (
      dupDiff.combinedRegressions.length !== 1 ||
      (dupDiff.entrypointRegressions['./mod.ts']?.length ?? 0) !== 1
    ) {
      throw new Error(`Multiset duplicate control failed: ${JSON.stringify(dupDiff)}`);
    }

    // Control 4: standalone-zero clean passes, dirty fails
    const cleanRun = await runRawDocLint(tmpDir, ['./clean.ts']);
    if (cleanRun.code !== 0) {
      throw new Error(`Clean standalone-zero control failed: ${cleanRun.output}`);
    }
    const dirtyRun = await runRawDocLint(tmpDir, ['./mod.ts']);
    if (dirtyRun.code !== 0) {
      // mod.ts is clean right now; make it dirty to confirm non-zero
    }
    await Deno.writeTextFile(
      `${tmpDir}/clean.ts`,
      `export function undocumented(): number { return 1; }\n`,
    );
    const dirtyCleanRun = await runRawDocLint(tmpDir, ['./clean.ts']);
    if (dirtyCleanRun.code === 0) {
      throw new Error('Dirty standalone-zero control unexpectedly exited 0');
    }

    console.log(
      'PASS check-doc-lint-identities.ts --self-test (line-shift=PASS, same-file declaration swap=CAUGHT, multiset duplicate=CAUGHT, standalone-zero=PASS/CAUGHT).',
    );
  } finally {
    await Deno.remove(tmpDir, { recursive: true }).catch(() => undefined);
  }
}

function parseArgs(args: readonly string[]): {
  root?: string;
  snapshotPath?: string;
  baselinePath?: string;
  standaloneZero: string[];
  selfTest: boolean;
} {
  let root: string | undefined;
  let snapshotPath: string | undefined;
  let baselinePath: string | undefined;
  const standaloneZero: string[] = [];
  let selfTest = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--root') root = args[++i];
    else if (arg === '--snapshot') snapshotPath = args[++i];
    else if (arg === '--baseline') baselinePath = args[++i];
    else if (arg === '--standalone-zero') standaloneZero.push(args[++i]);
    else if (arg === '--self-test') selfTest = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (selfTest) return { selfTest, standaloneZero };
  if (!root) throw new Error('--root <package-dir> is required (or pass --self-test)');
  if (!snapshotPath && !baselinePath && standaloneZero.length === 0) {
    throw new Error('Provide at least one of --snapshot, --baseline, or --standalone-zero');
  }
  return { root, snapshotPath, baselinePath, standaloneZero, selfTest };
}

const opts = parseArgs(Deno.args);
if (opts.selfTest) {
  await runSelfTest();
  Deno.exit(0);
}

const current = await collectSnapshot(opts.root!);

if (opts.snapshotPath) {
  await Deno.writeTextFile(opts.snapshotPath, JSON.stringify(current, null, 2) + '\n');
  console.log(
    `Wrote doc-lint identity snapshot for ${opts.root} (${current.entrypoints.length} entrypoints, ${current.combined.length} combined identities) -> ${opts.snapshotPath}`,
  );
  Deno.exit(0);
}

let failures = 0;

// 1. Standalone 0-diagnostic enforcement on newly added subpaths
for (const ep of opts.standaloneZero) {
  const absRoot = await Deno.realPath(opts.root!);
  const absRepoRoot = await findRepoRoot(absRoot);
  const run = await runRawDocLint(absRoot, [ep]);
  const ids = parseRunIdentities(run, ep, absRoot, absRepoRoot);
  if (run.code !== 0 || ids.length > 0) {
    failures += 1;
    console.error(`FAIL standalone-zero ${ep}: exit=${run.code}, diagnostics=${ids.length}`);
    for (const d of ids) {
      console.error(`  [${d.code}] ${d.file} (${d.declaration}): ${d.message}`);
    }
  } else {
    console.log(`PASS standalone-zero ${ep}: 0 diagnostics`);
  }
}

// 2. Declaration-level multiset per-entrypoint AND combined diagnostic-identity diff against baseline
if (opts.baselinePath) {
  const baseline = JSON.parse(await Deno.readTextFile(opts.baselinePath)) as Snapshot;
  const diff = evaluateBaselineDiff(baseline, current);
  if (diff.combinedRegressions.length > 0) {
    failures += diff.combinedRegressions.length;
    console.error(
      `FAIL combined (${opts.root}): ${diff.combinedRegressions.length} new diagnostic identity(s):`,
    );
    for (const d of diff.combinedRegressions) {
      console.error(`  [${d.code}] ${d.file} (${d.declaration}): ${d.message}`);
    }
  }
  for (const [ep, regs] of Object.entries(diff.entrypointRegressions)) {
    failures += regs.length;
    console.error(`FAIL entrypoint ${ep}: ${regs.length} new diagnostic identity(s):`);
    for (const d of regs) {
      console.error(`  [${d.code}] ${d.file} (${d.declaration}): ${d.message}`);
    }
  }
}

if (failures > 0) {
  console.error(`Doc-lint identity gate FAILED (${failures} regression(s)).`);
  Deno.exit(1);
}
console.log(
  `PASS doc-lint identity gate for ${opts.root} (${current.entrypoints.length} entrypoints, ${current.combined.length} combined identities, 0 new regressions).`,
);

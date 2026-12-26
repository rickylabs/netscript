import { join, relative } from '@std/path';
import { compare, parse as parseSemver } from '@std/semver';
import { parse as parseBabel } from 'npm:@babel/parser@8.1.9';
import {
  discoverTests,
  type ShardManifest,
  validateManifest,
} from '../../../.github/scripts/ci-test-shards.ts';

/** Finding emitted by F-22 (`check-test-hygiene.ts`). */
export interface TestHygieneFinding {
  rule:
    | 'F-22:run-tests-excluded'
    | 'F-22:no-run-code-refs'
    | 'F-22:expired-sunset'
    | 'F-22:malformed-sunset'
    | 'F-22:shard-drift'
    | 'F-22:test-size';
  severity: 'error' | 'warning';
  path?: string;
  message: string;
}

/** Sunset annotation discovered in a test file comment. */
export interface SunsetTag {
  path: string;
  target: string;
  kind: 'semver' | 'issue';
  expired: boolean;
}

/** Structured verdict emitted by F-22 (`check-test-hygiene.ts`). */
export interface TestHygieneReport {
  gate: 'F-22:test-hygiene';
  ok: boolean;
  strictDrift: boolean;
  currentVersion: string;
  counts: {
    discoveredTests: number;
    runTestsDiscovered: number;
    runCodeRefs: number;
    expiredSunsets: number;
    malformedSunsets: number;
    unmeasuredShards: number;
    removedShards: number;
    driftPct: number;
    oversizedTests: number;
    errors: number;
    warnings: number;
  };
  sunsetTags: SunsetTag[];
  findings: TestHygieneFinding[];
}

export interface TestHygieneOptions {
  root?: string;
  strictDrift?: boolean;
  maxDriftPct?: number;
  maxTestLoc?: number;
  currentVersion?: string;
}

const CODE_SCAN_ROOTS = ['packages', 'plugins', 'apps', 'tools'] as const;
const CODE_EXTENSIONS = /\.(?:ts|tsx|js|mjs|cjs|mts|cts)$/;
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.deno',
  '.generated',
  '_fresh',
  '.output',
  'vendor',
]);
const RUNS_PATH_RE = /\.llm[\\/]+runs(?:[\\/]|['"`]|$)/;
const RUNS_JOIN_RE =
  /\b(?:join|resolve)\s*\([\s\S]{0,160}?['"`]\.llm['"`][\s\S]{0,80}?['"`]runs['"`]/;
const SUNSET_MARKER_RE = /(?:^|\n)[ \t*]*@sunset\b([^\n]*)/g;
const SUNSET_VALID_SEMVER_RE = /^\s+v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\s|$|[-—–:;,.])/;
const SUNSET_VALID_ISSUE_RE = /^\s+(#\d+)(?:\s|$|[-—–:;,.])/;

interface CommentSpan {
  start: number;
  end: number;
  value: string;
}

function parseCommentSpans(source: string, filePath = 'file.ts'): CommentSpan[] {
  const isJsx = /\.[cm]?[jt]sx$/i.test(filePath);
  const attempts: Array<Array<'typescript' | 'jsx' | 'decorators-legacy'>> = isJsx
    ? [['typescript', 'jsx', 'decorators-legacy'], ['typescript', 'decorators-legacy']]
    : [['typescript', 'decorators-legacy'], ['typescript', 'jsx', 'decorators-legacy']];

  for (const plugins of attempts) {
    try {
      const ast = parseBabel(source, {
        sourceType: 'unambiguous',
        errorRecovery: true,
        allowReturnOutsideFunction: true,
        plugins,
      });
      const raw = (ast as unknown as {
        comments?: Array<{ start?: number | null; end?: number | null; value?: string }>;
      }).comments ?? [];
      const spans: CommentSpan[] = [];
      for (const c of raw) {
        if (
          typeof c.start === 'number' && typeof c.end === 'number' && typeof c.value === 'string'
        ) {
          spans.push({ start: c.start, end: c.end, value: c.value });
        }
      }
      return spans;
    } catch {
      // Try next plugin combination.
    }
  }
  return [];
}

/**
 * Strip comments using `@babel/parser` AST spans so regex literals (e.g. `/["]/`) and JSX text
 * apostrophes (`don't`) never desynchronize comment/string tracking.
 */
export function stripCodeComments(source: string, filePath = 'file.ts'): string {
  const spans = parseCommentSpans(source, filePath);
  if (spans.length === 0) return source;
  spans.sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) out += source.slice(cursor, span.start);
    out += ' ';
    cursor = Math.max(cursor, span.end);
  }
  if (cursor < source.length) out += source.slice(cursor);
  return out;
}

/** Extract comment text from a TS/TSX/JS module using `@babel/parser` AST comment spans. */
export function extractComments(source: string, filePath = 'file.ts'): string {
  return parseCommentSpans(source, filePath).map((span) => span.value).join('\n');
}

async function walkCodeFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  async function visit(dir: string): Promise<void> {
    let entries: Deno.DirEntry[];
    try {
      entries = [];
      for await (const entry of Deno.readDir(dir)) entries.push(entry);
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return;
      throw error;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory) await visit(full);
      else if (entry.isFile && CODE_EXTENSIONS.test(entry.name)) {
        files.push(relative(root, full).replaceAll('\\', '/'));
      }
    }
  }
  for (const top of CODE_SCAN_ROOTS) {
    await visit(join(root, top));
  }
  return files.sort();
}

async function resolveCurrentVersion(root: string, override?: string): Promise<string> {
  if (override) return override;
  try {
    const raw = JSON.parse(await Deno.readTextFile(join(root, 'deno.json'))) as {
      version?: unknown;
    };
    if (typeof raw.version === 'string' && raw.version.trim().length > 0) {
      return raw.version.trim();
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return '0.0.0';
}

/** Run F-22 test hygiene checks against `root` (defaults to `Deno.cwd()`). */
export async function checkTestHygiene(
  options: TestHygieneOptions = {},
): Promise<TestHygieneReport> {
  const root = options.root ?? Deno.cwd();
  const strictDrift = options.strictDrift ?? false;
  const maxDriftPct = options.maxDriftPct ?? 15;
  const maxTestLoc = options.maxTestLoc ?? 500;
  const currentVersion = await resolveCurrentVersion(root, options.currentVersion);
  const parsedCurrent = parseSemver(currentVersion);

  const findings: TestHygieneFinding[] = [];
  const sunsetTags: SunsetTag[] = [];

  // 1. Blocking: discoverTests() must never return `.llm/runs/**` modules.
  const discovered = await discoverTests(root);
  const runTests = discovered.filter((path) => path.startsWith('.llm/runs/'));
  for (const path of runTests) {
    findings.push({
      rule: 'F-22:run-tests-excluded',
      severity: 'error',
      path,
      message:
        `discoverTests() returned historical run test ${path}; keep .llm/runs/ excluded from bulk test discovery`,
    });
  }

  // 2. Blocking (AP-34): executable code under packages/, plugins/, apps/, tools/ must not
  // import or read `.llm/runs` (including join('.llm', 'runs')).
  const codeFiles = await walkCodeFiles(root);
  let runCodeRefs = 0;
  for (const relPath of codeFiles) {
    const source = await Deno.readTextFile(join(root, relPath));
    // Fast prefilter before invoking Babel parser.
    if (!source.includes('.llm')) continue;
    const executable = stripCodeComments(source, relPath);
    if (RUNS_PATH_RE.test(executable) || RUNS_JOIN_RE.test(executable)) {
      runCodeRefs++;
      findings.push({
        rule: 'F-22:no-run-code-refs',
        severity: 'error',
        path: relPath,
        message:
          `AP-34 violation: ${relPath} references .llm/runs in executable code; copy needed fixtures into package-owned tests/fixtures/`,
      });
    }
  }

  // 3. Blocking (AP-30) + Warning (F-10): inspect discovered test files for `@sunset` tags and LOC.
  let expiredSunsets = 0;
  let malformedSunsets = 0;
  let oversizedTests = 0;
  for (const relPath of discovered) {
    const source = await Deno.readTextFile(join(root, relPath));
    const loc = source.split(/\r?\n/).length;
    if (loc > maxTestLoc) {
      oversizedTests++;
      findings.push({
        rule: 'F-22:test-size',
        severity: 'warning',
        path: relPath,
        message: `F-10 test-size warning: ${relPath} is ${loc} LOC (threshold ${maxTestLoc})`,
      });
    }

    if (!source.includes('@sunset')) continue;
    const comments = extractComments(source, relPath);
    for (const match of comments.matchAll(SUNSET_MARKER_RE)) {
      const rest = match[1] ?? '';
      const semverMatch = SUNSET_VALID_SEMVER_RE.exec(rest);
      if (semverMatch) {
        const target = semverMatch[1];
        let expired = false;
        try {
          expired = compare(parsedCurrent, parseSemver(target)) >= 0;
        } catch {
          expired = false;
        }
        sunsetTags.push({ path: relPath, target, kind: 'semver', expired });
        if (expired) {
          expiredSunsets++;
          findings.push({
            rule: 'F-22:expired-sunset',
            severity: 'error',
            path: relPath,
            message:
              `AP-30 violation: @sunset ${target} has passed (current version ${currentVersion}); remove this transitional test`,
          });
        }
        continue;
      }
      const issueMatch = SUNSET_VALID_ISSUE_RE.exec(rest);
      if (issueMatch) {
        sunsetTags.push({ path: relPath, target: issueMatch[1], kind: 'issue', expired: false });
        continue;
      }
      malformedSunsets++;
      findings.push({
        rule: 'F-22:malformed-sunset',
        severity: 'error',
        path: relPath,
        message:
          `AP-30 violation: malformed @sunset tag '@sunset${rest.trimEnd()}' (expected '@sunset <M.m.p>' or '@sunset #<issue>')`,
      });
    }
  }

  // 4. Warn on PR / block on `--strict-drift` (AP-31): shard manifest unmeasured drift.
  let unmeasuredShards = 0;
  let removedShards = 0;
  let driftPct = 0;
  const manifestPath = join(root, '.github/scripts/ci-test-shards.json');
  try {
    const manifest: ShardManifest = JSON.parse(await Deno.readTextFile(manifestPath));
    const assignment = validateManifest(manifest, discovered);
    unmeasuredShards = assignment.unmeasured.length;
    removedShards = assignment.removed.length;
    driftPct = discovered.length > 0
      ? Number(((unmeasuredShards / discovered.length) * 100).toFixed(2))
      : 0;
    if (driftPct > maxDriftPct) {
      findings.push({
        rule: 'F-22:shard-drift',
        severity: strictDrift ? 'error' : 'warning',
        path: '.github/scripts/ci-test-shards.json',
        message:
          `AP-31 shard drift is ${driftPct}% (${unmeasuredShards}/${discovered.length} unmeasured > ${maxDriftPct}% threshold); refresh via .github/scripts/update-ci-test-shards.ts`,
      });
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) {
      findings.push({
        rule: 'F-22:shard-drift',
        severity: strictDrift ? 'error' : 'warning',
        path: '.github/scripts/ci-test-shards.json',
        message: `Unable to validate shard manifest: ${
          error instanceof Error ? error.message : String(error)
        }`,
      });
    }
  }

  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  return {
    gate: 'F-22:test-hygiene',
    ok: errors === 0,
    strictDrift,
    currentVersion,
    counts: {
      discoveredTests: discovered.length,
      runTestsDiscovered: runTests.length,
      runCodeRefs,
      expiredSunsets,
      malformedSunsets,
      unmeasuredShards,
      removedShards,
      driftPct,
      oversizedTests,
      errors,
      warnings,
    },
    sunsetTags,
    findings,
  };
}

function parseCliArgs(args: string[]): TestHygieneOptions & { pretty: boolean } {
  const options: TestHygieneOptions & { pretty: boolean } = { pretty: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    else if (arg === '--pretty') options.pretty = true;
    else if (arg === '--strict-drift') options.strictDrift = true;
    else if (arg === '--root') {
      const raw = args[++i];
      if (!raw) throw new Error('Missing value for --root');
      options.root = raw;
    } else if (arg === '--max-drift-pct') {
      const raw = args[++i];
      const parsed = Number(raw);
      if (!raw?.trim() || !Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`Invalid --max-drift-pct value '${raw ?? ''}'`);
      }
      options.maxDriftPct = parsed;
    } else if (arg === '--max-test-loc') {
      const raw = args[++i];
      const parsed = Number(raw);
      if (!raw?.trim() || !Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --max-test-loc value '${raw ?? ''}'`);
      }
      options.maxTestLoc = parsed;
    } else if (arg === '--current-version') {
      const raw = args[++i];
      if (!raw) throw new Error('Missing value for --current-version');
      options.currentVersion = raw;
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

if (import.meta.main) {
  const { pretty, ...options } = parseCliArgs(Deno.args);
  const report = await checkTestHygiene(options);
  if (pretty) {
    const status = report.ok ? 'PASS' : 'FAIL';
    console.log(
      `F-22 test hygiene: ${status} (tests=${report.counts.discoveredTests}, errors=${report.counts.errors}, warnings=${report.counts.warnings}, drift=${report.counts.driftPct}%, oversized>${
        options.maxTestLoc ?? 500
      }=${report.counts.oversizedTests})`,
    );
    for (const f of report.findings.filter((item) => item.severity === 'error')) {
      console.error(`  [ERROR] ${f.rule}${f.path ? ` (${f.path})` : ''}: ${f.message}`);
    }
    const driftWarn = report.findings.find((item) =>
      item.rule === 'F-22:shard-drift' && item.severity === 'warning'
    );
    if (driftWarn) {
      console.warn(`  [WARN] ${driftWarn.rule}: ${driftWarn.message}`);
    }
  } else {
    console.log(JSON.stringify({
      ...report,
      findings: report.findings.filter((f) => f.rule !== 'F-22:test-size'),
    }));
  }
  if (!report.ok) Deno.exit(1);
}

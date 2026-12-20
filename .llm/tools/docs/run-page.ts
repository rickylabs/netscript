/**
 * deno task docs:run <page> [--dry-run] [--out <path>] [--timeout-ms <ms>] [--json]
 * Run trusted pages only. Each shell fence is one script in the same project, with its own
 * shell. Mark an interactive fence with <!-- run: skip interactive --> or "run: skip daemon".
 * Following result fences quote the output in order. A skipped fence is never recorded as run.
 */
import { parseArgs } from 'node:util';
import { isAbsolute, join, relative, resolve } from '@std/path';
import { canParse } from '@std/semver';
import { z } from 'zod';
import { readToolVersions, type VersionTokens } from '../../../apps/docs/content/tokens.ts';
import {
  createExampleWorkspace,
  EXAMPLE_SHELL,
  isolatedShellEnv,
  REPO_ROOT,
} from './example-workspace.ts';
import { runSnippetProcess } from './snippet-process.ts';
import { isTerminal, pageNodes, receiptKey, sha256, writeJson } from './page-source.ts';

const stepSchema = z.object({
  line: z.int().positive(),
  command: z.string(),
  expected: z.array(z.object({ line: z.int().positive(), text: z.string() })),
  skip: z.string().optional(),
});
export interface PageStep {
  line: number;
  command: string;
  expected: { line: number; text: string }[];
  skip?: string;
}
const recorded = stepSchema.extend({
  exitCode: z.int().nullable(),
  stdout: z.string(),
  stderr: z.string(),
  ok: z.boolean(),
});
const tokensSchema = z.object({
  version: z.string(),
  'version.stable': z.string(),
  'version.deno': z.string(),
  'version.aspire': z.string(),
});
export const RunSchema: z.ZodType<RunReceipt> = z.object({
  schemaVersion: z.literal(1),
  page: z.string(),
  version: z.string().refine(canParse),
  tokens: tokensSchema.optional(),
  date: z.iso.date(),
  digest: z.string(),
  steps: z.array(recorded),
  ok: z.boolean(),
  // A checker can add independent trigger and search evidence for each quoted error.
  recovery: z.array(
    z.object({ message: z.string(), triggered: z.boolean(), firstResult: z.string() }),
  ).optional(),
});
export interface RunReceipt {
  schemaVersion: 1;
  page: string;
  version: string;
  tokens?: VersionTokens;
  date: string;
  digest: string;
  ok: boolean;
  steps: (PageStep & { exitCode: number | null; stdout: string; stderr: string; ok: boolean })[];
  recovery?: { message: string; triggered: boolean; firstResult: string }[];
}

function stripShellPrompts(script: string): string {
  const heredocs: { delimiter: string; stripTabs: boolean }[] = [];
  return script.split('\n').map((line) => {
    if (heredocs.length > 0) {
      const current = heredocs[0]!;
      const candidate = current.stripTabs ? line.replace(/^\t+/, '') : line;
      if (candidate === current.delimiter) heredocs.shift();
      return line;
    }
    const stripped = line.replace(/^\$ /, '');
    for (const match of stripped.matchAll(/<<(-?)\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_][\w-]*))/g)) {
      const delimiter = match[2] ?? match[3] ?? match[4];
      if (delimiter) heredocs.push({ delimiter, stripTabs: match[1] === '-' });
    }
    return stripped;
  }).join('\n');
}

export function extractSteps(source: string): PageStep[] {
  const steps: PageStep[] = [];
  let last: PageStep | undefined;
  for (const item of pageNodes(source)) {
    const { node, notes, line, role } = item;
    if (node.type === 'html') {
      if (notes.role && notes.role !== 'result' && notes.role !== 'margin-note') last = undefined;
      continue;
    }
    if (role === 'margin-note') continue;
    if (node.type === 'code' && role === 'result' && last) {
      last.expected.push({ line: line + 1, text: node.value });
      continue;
    }
    last = undefined;
    if (node.type !== 'code' || !isTerminal(item)) continue;
    const command = stripShellPrompts(node.value);
    const marker = notes.run ?? node.meta ?? '';
    const skip = /^(?:skip\b|interactive\b|daemon\b|no-run\b)/i.test(marker) ? marker : undefined;
    last = { line: line + 1, command, expected: [], skip };
    steps.push(last);
  }
  return steps;
}

/** Ignore volatile values only in a recognized context. Keep status codes and counts literal. */
export function normalizeOutput(value: string): string {
  return value.replaceAll('\r\n', '\n').trimEnd()
    .replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi, '<uuid>')
    .replace(
      /\b(?:\d{4}-\d\d-\d\d[T ])?\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?\b/g,
      '<timestamp>',
    )
    .replace(
      /((?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):|\bport[ =:]+)\d{4,5}\b/gi,
      '$1<port>',
    );
}

export function matchesOutput(expected: string, stdout: string, stderr = ''): boolean {
  const wanted = normalizeOutput(expected);
  if (!wanted) return !normalizeOutput(stdout + stderr);
  return [stdout, stderr, stdout + stderr].some((s) => normalizeOutput(s) === wanted);
}

function evidence(step: PageStep) {
  return { command: step.command, expected: step.expected.map((x) => x.text), skip: step.skip };
}
export function commandDigest(steps: readonly PageStep[]): Promise<string> {
  return sha256(JSON.stringify(steps.map(evidence)));
}

let defaultTokens: Promise<VersionTokens> | undefined;

async function readRunTokens(versionOverride?: string): Promise<VersionTokens> {
  if (!versionOverride) {
    return await (defaultTokens ??= (async () => {
      const { version } = JSON.parse(
        await Deno.readTextFile(join(REPO_ROOT, 'packages/cli/deno.json')),
      ) as { version: string };
      const toolchain = await Deno.readTextFile(join(REPO_ROOT, '.github/toolchain.env'));
      return {
        version,
        'version.stable': version,
        ...readToolVersions(toolchain),
      };
    })());
  }
  const base = await readRunTokens();
  return { ...base, version: versionOverride, 'version.stable': versionOverride };
}

function expandTokens(text: string, tokens: VersionTokens): string {
  return text.replace(
    /\{\{(version(?:\.(?:stable|deno|aspire))?)\}\}/g,
    (_, key: keyof VersionTokens) => tokens[key],
  );
}

function outputProblem(
  step: PageStep,
  stdout: string,
  stderr: string,
  tokens: VersionTokens,
): number | undefined {
  if (!step.expected.length) return;
  const text = expandTokens(step.expected.map((x) => x.text).join('\n'), tokens);
  if (matchesOutput(text, stdout, stderr)) return;
  const actual = normalizeOutput(stdout + stderr).split('\n');
  const expected = normalizeOutput(text).split('\n');
  let index = expected.findIndex((s, i) => s !== actual[i]);
  if (index < 0) index = expected.length - 1;
  for (const block of step.expected) {
    const size = block.text.split('\n').length;
    if (index < size) return block.line + index;
    index -= size;
  }
  return step.line;
}

export interface RunProblem {
  line: number;
  message: string;
}

/** Recompute the verdict from the current page and raw streams. Line shifts alone are harmless. */
export async function verifyReceipt(
  page: string,
  steps: readonly PageStep[],
  input: unknown,
): Promise<RunProblem[]> {
  const line = steps[0]?.line ?? 1;
  const parsed = RunSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return [{
      line: steps[Number(issue.path[1])]?.line ?? line,
      message: input === undefined
        ? 'Missing run receipt. Run docs:run.'
        : `Invalid run receipt at ${issue.path.join('.') || 'root'}. Run docs:run.`,
    }];
  }
  const receipt = parsed.data;
  const tokens = receipt.tokens ?? await readRunTokens(receipt.version);
  const errors: RunProblem[] = [];
  for (const [i, step] of steps.entries()) {
    const run = receipt.steps[i];
    if (!run) {
      errors.push({
        line: step.line,
        message: receipt.ok ? 'Command changed. Run docs:run again.' : 'Step did not run.',
      });
      continue;
    }
    if (run.command !== step.command || run.skip !== step.skip) {
      errors.push({ line: step.line, message: 'Command changed. Run docs:run again.' });
      continue;
    }
    const changed = step.expected.find((block, j) => block.text !== run.expected[j]?.text);
    if (changed || step.expected.length !== run.expected.length) {
      errors.push({
        line: changed?.line ?? step.line,
        message: 'Quoted output changed. Run docs:run again.',
      });
      continue;
    }
    const mismatch = step.skip
      ? step.expected[0]?.line
      : outputProblem(step, run.stdout, run.stderr, tokens);
    if (mismatch) errors.push({ line: mismatch, message: 'Quoted output differs from the run.' });
    if (run.exitCode !== (step.skip ? null : 0) || (!run.ok && !mismatch)) {
      errors.push({ line: step.line, message: `Step failed with exit code ${run.exitCode}.` });
    }
  }
  if (
    !errors.length &&
    (receipt.page !== page || receipt.steps.length !== steps.length ||
      receipt.digest !== await commandDigest(steps))
  ) {
    errors.push({ line, message: 'Stale page or command digest. Run docs:run again.' });
  }
  if (!receipt.ok && !errors.length) {
    errors.push({ line, message: 'Run receipt reports a failure.' });
  }
  return errors;
}

export async function runPage(
  page: string,
  steps: PageStep[],
  timeoutMs: number,
  create: typeof createExampleWorkspace = createExampleWorkspace,
): Promise<RunReceipt> {
  const tokens = await readRunTokens();
  const { version } = tokens;
  const runs: RunReceipt['steps'] = [];
  const workspace = await create({ isolated: true });
  try {
    for (const step of steps) {
      if (step.skip) {
        runs.push({
          ...step,
          exitCode: null,
          stdout: '',
          stderr: '',
          ok: step.expected.length === 0,
        });
        continue;
      }
      const script = EXAMPLE_SHELL + 'set -e\n' + expandTokens(step.command, tokens);
      const { code, stdout, stderr, interrupted } = await runSnippetProcess('sh', ['-c', script], {
        cwd: workspace.root,
        source: `${page}:${step.line}`,
        timeoutMs,
        env: isolatedShellEnv(),
      });
      runs.push({
        ...step,
        exitCode: code,
        stdout,
        stderr,
        ok: code === 0 && !outputProblem(step, stdout, stderr, tokens),
      });
      if (interrupted) break;
    }
  } finally {
    await workspace.remove();
  }
  return {
    schemaVersion: 1,
    page,
    version,
    tokens,
    date: new Date().toISOString().slice(0, 10),
    digest: await commandDigest(steps),
    steps: runs,
    ok: runs.length === steps.length && runs.every((r) => r.ok),
  };
}

export async function runMain(args: string[]): Promise<number> {
  const usage = 'deno task docs:run <page> [--out <path>] [--timeout-ms <ms>] [--dry-run] [--json]';
  if (args.includes('--help')) {
    console.log(
      [
        usage,
        'Each shell fence runs in a separate shell in the same fresh project.',
        'Use <!-- run: skip daemon --> or <!-- run: skip interactive --> before a fence to skip it.',
        'Result fences immediately following a command (or after a margin-note on it) are checked against that command. A skipped command cannot verify output.',
        'Only run trusted pages. Commands have the permissions of your account.',
      ].join('\n'),
    );
    return 0;
  }
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        out: { type: 'string' },
        'timeout-ms': { type: 'string', default: '120000' },
        'dry-run': { type: 'boolean' },
        json: { type: 'boolean' },
      },
    });
  } catch {
    console.error(usage);
    return 2;
  }
  const { values, positionals } = parsed;
  const timeout = Number(values['timeout-ms']);
  if (
    positionals.length !== 1 || !Number.isSafeInteger(timeout) || timeout < 1 ||
    timeout > 2147483647 || values.out === ''
  ) {
    console.error(usage);
    return 2;
  }
  const file = resolve(positionals[0]!);
  const content = join(REPO_ROOT, 'docs/content');
  const relToContent = relative(content, file);
  const insideContent = !isAbsolute(relToContent) && !/^\.\.(?:[\\/]|$)/.test(relToContent);
  if (!values['dry-run'] && !values.out && !insideContent) {
    console.error('Pass --out <path> when running a file outside docs/content/.');
    return 2;
  }
  const page = receiptKey(content, file);
  const steps = extractSteps(await Deno.readTextFile(file));
  if (values['dry-run']) {
    console.log(JSON.stringify({ page, steps }, null, 2));
    return 0;
  }
  const receipt = await runPage(page, steps, timeout);
  const out = values.out ?? join(content, '_data/runs', page + '.json');
  await writeJson(out, receipt);
  if (values.json) console.log(JSON.stringify(receipt, null, 2));
  else {
    console.log(`${out}  ${receipt.ok ? 'PASS' : 'FAIL'}`);
    for (const p of await verifyReceipt(page, steps, receipt)) {
      console.error(`${file}:${p.line} ${p.message}`);
    }
  }
  return receipt.ok ? 0 : 1;
}
if (import.meta.main) {
  Deno.exit(
    await runMain(Deno.args).catch((e) => {
      console.error(e.message);
      return 1;
    }),
  );
}

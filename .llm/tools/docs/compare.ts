/** Build a group report from frozen sources and measured evidence. No benchmark is run here. */
import { parseArgs } from 'node:util';
import { dirname, join } from '@std/path';
import { agentRows } from './comparison-agents.ts';
import { extractSecondLevelAnchors, readBaselinePage } from './coverage-map/sources.ts';
import { isValidCoverageTarget, readKnownTargets } from './coverage-map/targets.ts';
import type { CoverageBaselineManifest, CoverageRow } from './coverage-map/types.ts';
import { validateCoverageRows } from './coverage-map/validate.ts';
import { REPO_ROOT } from './example-workspace.ts';
import { countProseWords } from './grade/r4-size.ts';
import { ColdRunSchema, type GroupPlan, readPlan } from './group-plan.ts';
import { textOf } from '../../../apps/docs/content/page.ts';
import { pageNodes, readJson } from './page-source.ts';
import { extractSteps, RunSchema, verifyReceipt } from './run-page.ts';
import type { WalkMeasurement, WalksReport } from './walks.ts';

export {
  type ColdRunReceipt,
  ColdRunSchema,
  type GroupPlan,
  GroupPlanSchema,
} from './group-plan.ts';
const usage =
  'deno task docs:compare --group <N> [--plan <path>] [--out <path>] [--eval <json>] [--held-out <json>] [--walks <json>] [--strict] [--json]';

function table(columns: string[], rows: string[][]) {
  const row = (cells: string[]) =>
    '| ' + cells.map((s) => s.replaceAll('|', '\\|').replace(/\r?\n/g, ' ')).join(' | ') + ' |';
  return [row(columns), row(columns.map(() => '---')), ...rows.map(row)].join('\n');
}

interface Baseline {
  coverage?: CoverageBaselineManifest;
  agentEval: unknown;
  walks: WalksReport;
}

/** The file row owns its introduction. Each heading row owns the text up to the next H2. */
async function coverage(
  content: string,
  plan: GroupPlan,
  baseline: Baseline,
  newWords: number,
  failures: string[],
  readPage: typeof readBaselinePage,
) {
  const file = join(content, '_data/coverage.json');
  const rawJson = await Deno.readTextFile(file);
  const all: CoverageRow[] = JSON.parse(rawJson);
  const rows = all.filter((r) => r.group === plan.group);
  const known = await readKnownTargets(REPO_ROOT);
  const pages = new Set(known.pages);
  for (const p of plan.pages) pages.add(p.key === 'index' ? '/' : `/${p.key}/`);
  const knownTargets = { ...known, pages };
  const checked = await validateCoverageRows({
    rows: all,
    rawJson,
    file,
    knownTargets,
    group: plan.group,
    baselineManifest: baseline.coverage,
  });
  const mapped = rows.filter((r) =>
    r.to === 'dropped'
      ? r.reason?.trim() && !r.target
      : r.to && r.target && isValidCoverageTarget(r.target, r.to, knownTargets)
  );
  if (!checked.ok || !rows.length) {
    failures.push(checked.problems[0]?.message ?? 'No coverage rows for the group.');
  }
  const targets = new Set(mapped.map((r) => r.target).filter(Boolean));
  const words = new Map<string, number>();
  const templates = new Set<string>();
  const retained = mapped.filter((row) => row.to !== 'dropped');
  for (const row of retained) {
    const path = row.source.split('#')[0]!;
    if (!path.endsWith('.md')) {
      templates.add(path);
      continue;
    }
    if (words.has(path)) continue;
    const source = await readPage(REPO_ROOT, path);
    const lines = source.split(/\r?\n/);
    const starts = [{ key: path, index: 0 }];
    extractSecondLevelAnchors(
      source,
      (id, line) => starts.push({ key: path + '#' + id, index: line - 1 }),
    );
    for (const [i, start] of starts.entries()) {
      words.set(
        start.key,
        countProseWords(lines.slice(start.index, starts[i + 1]?.index).join('\n')),
      );
    }
  }
  const oldWords = retained.reduce((sum, r) => sum + (words.get(r.source) ?? 0), 0);
  return table([
    'Mapped rows',
    'Uncovered rows',
    'Dropped rows',
    'Targets',
    'Old Markdown words retained',
    'Old templates excluded',
    'New prose words',
  ], [
    [
      `${mapped.length}/${rows.length}`,
      String(rows.length - mapped.length),
      String(mapped.filter((r) => r.to === 'dropped').length),
      targets.size ? `${targets.size} (${[...targets].sort().join(', ')})` : '0',
      String(oldWords),
      String(templates.size),
      String(newWords),
    ],
  ]);
}

function walkRow(
  plan: GroupPlan,
  old: WalksReport,
  current: WalksReport | undefined,
  failures: string[],
) {
  const find = (report?: WalksReport) =>
    report?.walks.find((w) => w.group === plan.group && w.id === plan.walk);
  const before = find(old);
  const after = find(current);
  const valid = (walk?: WalkMeasurement) =>
    walk?.reached &&
    [walk.clicks, walk.pages, walk.wordsBeforeAnswer].every((n) =>
      n !== null && Number.isSafeInteger(n) && n >= 0
    );
  if (
    !before || current?.side !== 'new' || !valid(after) ||
    (before.reached &&
      (!valid(before) || after!.clicks! > before.clicks! ||
        after!.wordsBeforeAnswer! * 2 > before.wordsBeforeAnswer!))
  ) {
    failures.push(
      `Walk ${plan.walk} must reach the answer with no extra clicks and at most half the old words.`,
    );
  }
  const show = (w?: WalkMeasurement) =>
    !w
      ? 'missing'
      : !w.reached
      ? 'dead end'
      : `${w.clicks} clicks, ${w.pages} pages, ${w.wordsBeforeAnswer} words`;
  return [`Walk ${plan.walk}`, show(before), show(after), '', '', '', ''];
}

async function pageSource(content: string, key: string) {
  try {
    return await Deno.readTextFile(join(content, key + '.md'));
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
    try {
      return await Deno.readTextFile(join(content, key, 'index.md'));
    } catch (e) {
      if (!(e instanceof Deno.errors.NotFound)) throw e;
      return undefined;
    }
  }
}

/** Match the recovery paragraph syntax used by apps/docs/content/parts.ts. Markdown
 * handles error messages with nested backticks. Symptoms have no quoted error to search. */
function recoveryMessages(source: string) {
  const messages = new Set<string>();
  for (const { node, role } of pageNodes(source, true)) {
    if (role !== 'recovery' || node.type !== 'paragraph') continue;
    const [label, ...body] = node.children;
    if (label?.type !== 'strong' || textOf([label]) !== 'Message:') continue;
    const end = body.findIndex((n) => n.type === 'strong');
    messages.add(textOf(body.slice(0, end < 0 ? undefined : end)).trim());
  }
  return [...messages];
}

async function verification(
  content: string,
  plan: GroupPlan,
  baseline: Baseline,
  walks: WalksReport | undefined,
  failures: string[],
) {
  const rows = [walkRow(plan, baseline.walks, walks, failures)];
  let words = 0;
  for (const { key, type } of plan.pages) {
    const source = await pageSource(content, key);
    if (source === undefined) failures.push(`Missing page ${key}.`);
    words += countProseWords(source ?? '');
    const prefix = join(content, '_data/runs', key);
    const raw = await readJson(prefix + '.json');
    const problems = await verifyReceipt(key, extractSteps(source ?? ''), raw);
    if (problems.length) failures.push(`${key}:${problems[0]!.line} ${problems[0]!.message}`);
    const run = RunSchema.safeParse(raw).data;
    const messages = recoveryMessages(source ?? '');
    const recovered = messages.filter((m) =>
      run?.recovery?.some((r) =>
        r.message === m && r.triggered && r.firstResult === key
      )
    ).length;
    if (recovered !== messages.length) {
      failures.push(
        `${key} needs a trigger and first search result for each quoted error.`,
      );
    }
    const cold = ColdRunSchema.safeParse(await readJson(prefix + '.cold.json')).data;
    const first = key === plan.firstPage;
    const human = first || type === 'tutorial' || key === 'start/create-a-project';
    if (
      !cold || cold.page !== key || !cold.checkPassed || cold.stops.length ||
      (human && cold.kind !== 'human') || (first && cold.oldMinutes === undefined)
    ) {
      failures.push(
        `${key} needs a complete cold run without help.${human ? ' A person must run it.' : ''}${
          first ? ' Include the old time.' : ''
        }`,
      );
    }
    rows.push([
      key,
      first ? cold?.oldMinutes === undefined ? 'missing' : `${cold.oldMinutes} min` : '',
      cold ? `${cold.minutes} min, ${cold.runner} (${cold.kind}), ${cold.date}` : 'missing',
      problems.length
        ? 'fail'
        : `pass, ${run!.steps.filter((s) => !s.skip).length} steps, ${
          run!.steps.filter((s) => s.skip).length
        } skipped`,
      `${recovered}/${messages.length}`,
      cold ? cold.checkPassed ? 'pass' : 'fail' : 'missing',
      cold
        ? cold.stops.map((s) => [s.heading, s.note].filter(Boolean).join(' / ')).join(', ') ||
          'none'
        : 'missing',
    ]);
  }
  return {
    words,
    markdown: table([
      'Walk or page',
      'Old',
      'New walk or cold run',
      'Run receipt',
      'Recovery checks',
      'Cold check',
      'Stops',
    ], rows),
  };
}

async function json(path: string) {
  return JSON.parse(await Deno.readTextFile(path));
}

export async function compareMain(
  args: string[],
  content: string = join(REPO_ROOT, 'docs/content'),
  readPage: typeof readBaselinePage = readBaselinePage,
): Promise<number> {
  if (args.includes('--help')) {
    console.log(
      [
        usage,
        'Pass the JSON from docs:agent-eval with measures 1,2,3. Add the separate task and hard reports under "tasks" and "hard".',
        'Use counts-only JSON for --held-out and docs:walks --side new JSON for --walks.',
        'For each quoted error, a checker records {message, triggered, firstResult} in the run receipt recovery array. firstResult is the page key.',
        'Strict mode exits 1 for a failed threshold or missing required evidence.',
      ].join('\n'),
    );
    return 0;
  }
  let options;
  try {
    const path = { type: 'string' } as const;
    options = parseArgs({
      args,
      options: {
        group: path,
        plan: path,
        out: path,
        eval: path,
        'held-out': path,
        walks: path,
        strict: { type: 'boolean' },
        json: { type: 'boolean' },
      },
    }).values;
  } catch {
    console.error(usage);
    return 2;
  }
  if (!options.group || !/^\d+$/.test(options.group) || Object.values(options).includes('')) {
    console.error(usage);
    return 2;
  }
  const group = Number(options.group);
  const base = join(content, '_groups', 'g' + String(group).padStart(2, '0'));
  const plan = await readPlan(options.plan ?? base + '.json', group);
  const baseline: Baseline = await json(join(content, '_data/baseline.json'));
  const failures: string[] = [];
  const people = await verification(
    content,
    plan,
    baseline,
    options.walks ? await json(options.walks) : undefined,
    failures,
  );
  const lengths = await coverage(content, plan, baseline, people.words, failures, readPage);
  const agents = agentRows(
    plan,
    baseline.agentEval,
    options.eval ? await json(options.eval) : undefined,
    options['held-out'] ? await json(options['held-out']) : undefined,
    failures,
  );
  const markdown = [
    `# Group ${group}. ${plan.title}`,
    '## Coverage and length',
    lengths,
    '## Coding agents',
    'Right pages appear in the first three results. Answers in reach take at most two calls. A correct answer passes at least two of three runs.',
    table([
      'Questions',
      'Right page',
      'Other words',
      'Useful results (tokens)',
      'First response',
      'Links',
      'Answer in reach',
      'Median tokens',
      'Correct answers',
      'Removed API names',
      'Cost per correct answer',
    ], agents),
    '## People and verification',
    'The walk must reach the answer in at most the old click count and half the words. Recovery counts errors reproduced with the page first in search.',
    people.markdown,
    failures.length
      ? '## Failed checks\n\n' + failures.map((f) => '- ' + f).join('\n')
      : 'All required checks passed.',
  ].join('\n\n') + '\n';
  const out = options.out ?? base + '.report.md';
  await Deno.mkdir(dirname(out), { recursive: true });
  await Deno.writeTextFile(out, markdown);
  const ok = !failures.length;
  console.log(
    options.json
      ? JSON.stringify({ schemaVersion: 1, group, ok, failures, out, markdown }, null, 2)
      : markdown,
  );
  return options.strict && !ok ? 1 : 0;
}
if (import.meta.main) {
  Deno.exit(
    await compareMain(Deno.args).catch((e) => {
      console.error(e.message);
      return 1;
    }),
  );
}

/**
 * Project docs:agent-eval JSON onto counts only. Never echo benchmark rows, IDs or answers.
 * The --tasks and --hard modes run separately. Include their reports as "tasks" and "hard"
 * alongside "newWithoutHints" and "model" in the --eval file.
 */
import { z } from 'zod';
import type { GroupPlan } from './group-plan.ts';

const count = z.int().nonnegative();
const pair = z.object({ questions: count, passed: count });
const metric = z.object({
  questions: count,
  rightPageHits: count,
  comparableQuestions: count.optional(),
  reachEvaluated: count.optional(),
  answerInReachHits: count,
  medianTokens: z.number().nonnegative().optional(),
  otherWordsHits: count.optional(),
  otherWordsTotal: count.optional(),
  usefulTokens: count.optional(),
  recommendationTokens: count.optional(),
  firstResponseHits: count.optional(),
  firstResponseTotal: count.optional(),
  linksHits: count.optional(),
  linksTotal: count.optional(),
});
const model = pair.extend({
  removed: count,
  runs: count.optional(),
  perCorrect: z.object({ tokens: z.number(), minutes: z.number(), toolCalls: z.number() })
    .nullish(),
});
const retrieval = z.object({
  byGroup: z.array(z.object({ group: count, same: metric, changed: metric })),
});
const report = z.object({
  oldWithoutHints: retrieval.optional(),
  newWithoutHints: retrieval.optional(),
  model: z.object({
    summaries: z.array(z.object({
      side: z.string(),
      byGroup: z.array(z.object({
        group: count,
        same: model,
        changed: model,
      })),
    })).optional(),
  }).optional(),
  tasks: z.object({
    results: z.array(
      z.object({
        side: z.string(),
        task: z.string(),
        runs: z.array(z.object({ passed: z.boolean() })),
      }),
    ),
  }).optional(),
  hard: z.object({
    summaries: z.array(
      z.object({
        side: z.string(),
        decision: z.object({ points: z.number().nullable(), questions: count }),
        fault: pair,
        severalTopics: pair,
        notAvailable: pair,
      }),
    ),
  }).optional(),
});
type Report = z.infer<typeof report>;
const cohorts = ['same', 'changed'] as const;

function ratio(hits?: number, total?: number): string {
  return hits === undefined || total === undefined ? 'missing' : `${hits}/${total}`;
}

export function agentRows(
  plan: GroupPlan,
  baseline: unknown,
  current: unknown,
  held: unknown,
  failures: string[],
): string[][] {
  const rows: string[][] = [];
  const old = report.parse(baseline ?? {});
  const open = report.parse(current ?? {});
  const group = plan.group;
  const select = (input: Report, side: 'old' | 'new') => {
    const counts = (side === 'old' ? input.oldWithoutHints : input.newWithoutHints)?.byGroup.find(
      (g) => g.group === group,
    );
    const grades = input.model?.summaries?.find((s) => s.side === side)?.byGroup.find((g) =>
      g.group === group
    );
    return { counts, grades };
  };
  // When both corpora ran in one invocation they share the same server commit.
  const frozen = select(old, 'old');
  const rerun = select(open, 'old');
  const previous = rerun.counts ?? frozen.counts;
  const oldGrades = rerun.grades ?? frozen.grades;

  function add(label: string, m?: z.infer<typeof metric>, grade?: z.infer<typeof model>) {
    const cost = grade?.perCorrect;
    rows.push([
      label,
      ratio(m?.rightPageHits, m?.comparableQuestions ?? m?.questions),
      ratio(m?.otherWordsHits, m?.otherWordsTotal),
      ratio(m?.usefulTokens, m?.recommendationTokens),
      ratio(m?.firstResponseHits, m?.firstResponseTotal),
      ratio(m?.linksHits, m?.linksTotal),
      ratio(m?.answerInReachHits, m?.reachEvaluated ?? m?.questions),
      String(m?.medianTokens ?? 'missing'),
      ratio(grade?.passed, grade?.questions),
      String(grade?.removed ?? 'missing'),
      cost ? `${cost.tokens} tokens, ${cost.toolCalls} calls, ${cost.minutes} min` : 'missing',
    ]);
  }
  add('Old same', previous?.same, oldGrades?.same);

  function evaluate(input: Report, privateSet: boolean) {
    const label = privateSet ? 'Held out' : 'Open';
    const total = privateSet ? 4 : 8;
    const minimum = privateSet ? 3 : 8;
    const { counts, grades } = select(input, 'new');
    for (const api of cohorts) add(`${label} ${api}`, counts?.[api], grades?.[api]);
    if (!counts || counts.same.questions + counts.changed.questions !== total) {
      failures.push(`${label} results must cover ${total} questions.`);
      return;
    }
    for (const field of ['rightPageHits', 'answerInReachHits'] as const) {
      const denominator = field === 'rightPageHits' ? 'comparableQuestions' : 'reachEvaluated';
      if (
        cohorts.some((api) =>
          counts[api][field] > counts[api].questions ||
          (counts[api][denominator] ?? counts[api].questions) !== counts[api].questions
        ) ||
        counts.same[field] + counts.changed[field] < minimum
      ) {
        failures.push(
          `${label} ${
            field === 'rightPageHits' ? 'right page' : 'answer in reach'
          } needs ${minimum}/${total}.`,
        );
      }
    }
    // docs-checks currently supplies retrieval counts only. Check held-out model counts
    // when supplied. Open questions always require three-run model grades.
    if (!privateSet || input.model) {
      if (
        !grades || cohorts.some((api) =>
          grades[api].questions !== counts[api].questions ||
          grades[api].passed > grades[api].questions ||
          (grades[api].runs !== undefined && grades[api].runs !== 3 * grades[api].questions)
        ) ||
        grades.same.passed + grades.changed.passed < minimum
      ) {
        failures.push(
          `${label} correct answers need ${minimum}/${total} with two passes in three runs.`,
        );
      }
      if (grades && cohorts.some((api) => grades[api].removed > 0)) {
        failures.push(`${label} answers contain removed API names.`);
      }
    }
    if (!privateSet && counts.same.questions) {
      const before = previous?.same;
      const now = counts.same;
      const oldModelMissing = Boolean(grades) &&
        (!oldGrades || oldGrades.same.questions !== now.questions);
      if (
        !before || before.questions !== now.questions || now.rightPageHits < before.rightPageHits ||
        before.medianTokens === undefined || now.medianTokens === undefined ||
        now.medianTokens > before.medianTokens ||
        oldModelMissing ||
        (oldGrades && grades && grades.same.passed < oldGrades.same.passed)
      ) {
        failures.push(
          oldModelMissing
            ? 'Old model grades for unchanged questions are required to compare correct answers.'
            : 'Check the unchanged questions against the old right pages, median tokens and correct answers.',
        );
      }
    }
  }
  evaluate(open, false);
  if (held !== undefined) evaluate(report.parse(held), true);
  const detail = (name: string, value: string) =>
    rows.push([name, value, ...Array<string>(9).fill('')]);
  if (plan.task) {
    const task = open.tasks?.results.find((t) => t.side === 'new' && t.task === plan.task);
    const passes = task?.runs.filter((r) => r.passed).length;
    detail(`Task ${plan.task}`, ratio(passes, task?.runs.length));
    if (task?.runs.length !== 3 || (passes ?? 0) < 2) {
      failures.push(`Task ${plan.task} needs two passes in three runs.`);
    }
  } else detail('Tasks', 'None assigned');
  const hard = open.hard?.summaries.find((s) => s.side === 'new');
  detail(
    'Hard questions',
    hard
      ? `${hard.decision.points ?? 'missing'} points over ${hard.decision.questions} decisions, ${
        ratio(hard.fault.passed, hard.fault.questions)
      } faults, ${ratio(hard.severalTopics.passed, hard.severalTopics.questions)} across topics, ${
        ratio(hard.notAvailable.passed, hard.notAvailable.questions)
      } unavailable`
      : 'missing',
  );
  return rows;
}

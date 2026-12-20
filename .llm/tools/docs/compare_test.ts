import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { ColdRunSchema, compareMain, type GroupPlan, GroupPlanSchema } from './compare.ts';
import { agentRows } from './comparison-agents.ts';
import { checkCopy, rulesForPath } from './copy-policy.ts';
import { writeJson } from './page-source.ts';
import { commandDigest } from './run-page.ts';

const plan: GroupPlan = {
  schemaVersion: 1,
  group: 1,
  title: 'Jobs',
  firstPage: 'jobs',
  waitsFor: [],
  pages: ['jobs', 'mail', 'retry', 'queue'].map((key) => ({ key, type: 'guide', title: key })),
  exampleFiles: ['job.ts'],
  walk: 'send',
  task: 'T1',
};
const cold = {
  schemaVersion: 1,
  page: 'jobs',
  runner: 'Alex',
  kind: 'human',
  date: '2026-01-01',
  minutes: 7,
  oldMinutes: 11,
  checkPassed: true,
  stops: [],
};

Deno.test('group plans and cold runs reject incorrect versions, missing pages, bad dates and unsafe paths', () => {
  assertEquals(GroupPlanSchema.parse(plan), plan);
  for (
    const change of [
      { schemaVersion: 2 },
      { group: -1 },
      { waitsFor: [1.2] },
      { firstPage: 'absent' },
      { pages: [] },
      { pages: [...plan.pages, plan.pages[0]] },
      { exampleFiles: ['../db'] },
      { pages: [...plan.pages, { key: 'x', type: 'wrong', title: 'Title' }] },
    ]
  ) {
    assert(!GroupPlanSchema.safeParse({ ...plan, ...change }).success);
  }
  assert(ColdRunSchema.safeParse(cold).success);
  for (
    const change of [{ minutes: -1 }, { kind: 'unknown' }, { stops: [{}] }, { date: '2026-04-31' }]
  ) assert(!ColdRunSchema.safeParse({ ...cold, ...change }).success);
});

const metric = (questions: number) => ({
  questions,
  rightPageHits: questions,
  answerInReachHits: questions,
  medianTokens: 50,
  otherWordsHits: 1,
  otherWordsTotal: 2,
  usefulTokens: 6,
  recommendationTokens: 9,
  firstResponseHits: 1,
  firstResponseTotal: 1,
  linksHits: 1,
  linksTotal: 1,
});
const retrieval = { byGroup: [{ group: 1, same: metric(6), changed: metric(2) }] };
const grade = (questions: number) => ({
  questions,
  passed: questions,
  removed: 0,
  runs: questions * 3,
  perCorrect: { tokens: 12, toolCalls: 2, minutes: 1 },
});
const evaluation = {
  newWithoutHints: retrieval,
  model: {
    summaries: [
      { side: 'old', byGroup: [{ group: 1, same: grade(6), changed: grade(2) }] },
      { side: 'new', byGroup: [{ group: 1, same: grade(6), changed: grade(2) }] },
    ],
  },
  tasks: {
    results: [{ side: 'new', task: 'T1', runs: [true, true, false].map((passed) => ({ passed })) }],
  },
  hard: {
    summaries: [{
      side: 'new',
      decision: { points: 0.5, questions: 3 },
      fault: grade(1),
      severalTopics: grade(2),
      notAvailable: grade(1),
    }],
  },
};
const held = {
  newWithoutHints: {
    byGroup: [{ group: 1, same: metric(3), changed: { ...metric(1), rightPageHits: 0 } }],
  },
  rows: ['secret question'],
};
const walk = { id: 'send', group: 1, clicks: 2, pages: 3, wordsBeforeAnswer: 100, reached: true };
const baseline = {
  agentEval: { oldWithoutHints: retrieval },
  walks: { side: 'old', walks: [walk] },
};

Deno.test('agent thresholds reject missing, incomplete and regressed counts even when all totals look green', () => {
  const evaluate = (data: unknown, privateCounts: unknown = held) => {
    const failures: string[] = [];
    agentRows(plan, baseline.agentEval, data, privateCounts, failures);
    return failures;
  };
  assertEquals(evaluate(evaluation), []);
  const bad = structuredClone(evaluation);
  const counts = bad.newWithoutHints.byGroup[0]!;
  counts.changed.answerInReachHits--;
  counts.same.rightPageHits--;
  counts.same.medianTokens++;
  const model = bad.model.summaries[1]!.byGroup[0]!;
  model.same.removed++;
  model.changed.passed--;
  bad.tasks.results[0]!.runs[0]!.passed = false;
  const failed = structuredClone(held);
  failed.newWithoutHints.byGroup[0]!.same.rightPageHits--;
  assertEquals(evaluate(bad, failed).length, 7);
  assert(evaluate({ ...evaluation, model: undefined }).length);
  // Missing old model grades must fail instead of silently skipping the regression check.
  const withoutOldModel = {
    ...evaluation,
    model: { summaries: [evaluation.model.summaries[1]!] },
  };
  assert(
    evaluate(withoutOldModel).some((msg) => /Old model grades/.test(msg)),
    'Missing old model grades must produce a failure.',
  );
  assert(evaluate(undefined).length);
});

Deno.test('docs:compare writes three tables, separates cohorts and returns strict pass and fail', async () => {
  const dir = await Deno.makeTempDir();
  try {
    const save = (path: string, value: unknown) => writeJson(join(dir, path), value);
    await save('_groups/g01.json', plan);
    await save('_data/baseline.json', baseline);
    const mapped = [{ source: 'jobs.md', group: 1, to: 'page', target: '/jobs/' }, {
      source: 'jobs.md#mail',
      group: 1,
      to: 'merged',
      target: '/mail/',
    }];
    await save('_data/coverage.json', mapped);
    await save('eval.json', evaluation);
    await save('held.json', held);
    await save('walk.json', { side: 'new', walks: [{ ...walk, wordsBeforeAnswer: 50 }] });
    for (const { key } of plan.pages) {
      const message = 'Unknown job `mail`.';
      const recovery = key === 'jobs'
        ? '<!-- role: recovery -->\n**Message:** ``' + message + '``\n'
        : '';
      await Deno.writeTextFile(join(dir, key + '.md'), 'Send mail.\n' + recovery);
      await save(`_data/runs/${key}.json`, {
        schemaVersion: 1,
        page: key,
        date: cold.date,
        version: '1.0.0',
        ok: true,
        recovery: [{ message, triggered: true, firstResult: key }],
        steps: [],
        digest: await commandDigest([]),
      });
      await save(`_data/runs/${key}.cold.json`, { ...cold, page: key });
    }
    const args = [
      '--group',
      '1',
      '--eval',
      join(dir, 'eval.json'),
      '--held-out',
      join(dir, 'held.json'),
      '--walks',
      join(dir, 'walk.json'),
    ];
    const run = (...more: string[]) =>
      compareMain(
        [...args, ...more],
        dir,
        () => Promise.resolve('Intro.\n## Mail\nSend some mail.\n'),
      );
    assertEquals(await run('--strict'), 0);
    const read = () => Deno.readTextFile(join(dir, '_groups/g01.report.md'));
    const report = await read();
    assertEquals(checkCopy(report, rulesForPath('docs/content/_groups/g01.report.md')), []);
    assertEquals(report.match(/^## /gm)?.length, 3);
    for (
      const part of [
        'Open same | 6/6',
        'Open changed | 2/2',
        'Held out same | 3/3',
        'Held out changed | 0/1',
        '| 5 | 0 | 9 |',
        '1/1 | pass',
        '11 min',
        '7 min, Alex',
        '100 words',
        '50 words',
        '12 tokens',
        'Task T1 | 2/3',
        '0.5 points',
      ]
    ) assertStringIncludes(report, part);
    assert(!report.includes('secret question'));
    await save('_data/coverage.json', [mapped[0], { source: 'jobs.md#mail', group: 1 }]);
    await save('walk.json', {
      side: 'new',
      walks: [{ ...walk, clicks: 3, wordsBeforeAnswer: 51 }],
    });
    await save('_data/runs/jobs.cold.json', {
      ...cold,
      stops: [{ heading: 'Check', note: 'Asked for help' }],
    });
    await save('_data/runs/mail.json', { ok: true });
    await Deno.writeTextFile(
      join(dir, 'jobs.md'),
      '<!-- role: recovery -->\n**Message:** `Changed error`\n',
    );
    assertEquals(await run('--strict'), 1);
    for (
      const part of [
        '1/2',
        'Asked for help',
        'Invalid run receipt',
        'first search result',
        'no extra clicks',
        'without help',
      ]
    ) assertStringIncludes(await read(), part);
    assertEquals(await run('--json', '--out', join(dir, 'other.md')), 0);
    assertEquals(await Deno.readTextFile(join(dir, 'other.md')), await read());
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

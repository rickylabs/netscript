import { assert, assertEquals } from '@std/assert';
import {
  AGENT_TASKS,
  type DocQuestion,
  evaluateCorpus,
  loadQuestions,
  median,
  normalizeExpectedPage,
  unavailableModelReport,
  unavailableTaskReport,
} from '../benchmarks/agent-eval.ts';
import { tokens } from '../benchmarks/doc-retrieval.ts';

Deno.test('normalizeExpectedPage strips anchors, slashes and index suffixes', () => {
  assertEquals(normalizeExpectedPage('/guides/jobs/run-a-job/#retry'), 'guides/jobs/run-a-job');
  assertEquals(normalizeExpectedPage('/'), 'index');
  assertEquals(normalizeExpectedPage('guides/jobs/index.md'), 'guides/jobs');
});

Deno.test('median handles empty, odd and even arrays', () => {
  assertEquals(median([]), 0);
  assertEquals(median([30, 10, 20]), 20);
  assertEquals(median([40, 10, 30, 20]), 25);
});

Deno.test('evaluateCorpus scores measure 1 (right page) and measure 2 (answer in reach) deterministically', async () => {
  const oldRoot = await Deno.makeTempDir();
  const newRoot = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${oldRoot}/background-processing`, { recursive: true });
    await Deno.writeTextFile(
      `${oldRoot}/background-processing/workers.md`,
      '# Background workers\n\n## Retrying a job\n\nUse `defineJobHandler` and check `context.signal` between steps.\n',
    );
    await Deno.mkdir(`${newRoot}/guides/jobs`, { recursive: true });
    await Deno.writeTextFile(
      `${newRoot}/guides/jobs/run-a-job.md`,
      '# Run a job\n\n## Retries and cancellation\n\nWrite `defineJobHandler` and call `context.signal.throwIfAborted()`.\n',
    );
    // Underscore directory must never leak into evaluation.
    await Deno.mkdir(`${newRoot}/_facts`, { recursive: true });
    await Deno.writeTextFile(
      `${newRoot}/_facts/secret.md`,
      '# Facts\n\n`defineJobHandler` and `context.signal`.\n',
    );

    const questions: DocQuestion[] = [
      {
        id: 'g00-q1',
        group: 0,
        question: 'How do I stop a background job when its time limit expires?',
        api: 'same',
        pages: {
          old: ['background-processing/workers'],
          new: ['guides/jobs/run-a-job'],
        },
        facts: ['defineJobHandler', 'context.signal'],
        removed: [],
        compile: false,
      },
      {
        id: 'g07-q1',
        group: 7,
        question: 'How do I declare an endpoint contract?',
        api: 'changed',
        pages: {
          old: ['services-sdk/services'],
          new: ['guides/apis/define-a-contract'],
        },
        facts: [],
        removed: [],
        compile: true,
      },
    ];

    const oldRun1 = await evaluateCorpus({
      root: oldRoot,
      side: 'old',
      useRouteHints: false,
      questions,
    });
    const oldRun2 = await evaluateCorpus({
      root: oldRoot,
      side: 'old',
      useRouteHints: false,
      questions,
    });
    assertEquals(oldRun1, oldRun2);
    assertEquals(oldRun1.same.rightPageHits, 1);
    assertEquals(oldRun1.same.answerInReachHits, 1);
    assertEquals(oldRun1.changed.reachEvaluated, 0);
    assert(oldRun1.same.medianTokens > 0);
    assert(tokens('defineJobHandler') >= 1);

    const newRun = await evaluateCorpus({
      root: newRoot,
      side: 'new',
      useRouteHints: false,
      questions,
    });
    assertEquals(newRun.same.rightPageHits, 1);
    assertEquals(newRun.same.answerInReachHits, 1);
    assertEquals(newRun.rows[0]?.fetchedPages, ['guides/jobs/run-a-job']);
  } finally {
    await Deno.remove(oldRoot, { recursive: true });
    await Deno.remove(newRoot, { recursive: true });
  }
});

Deno.test('loadQuestions reads and filters question files by group', async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      `${dir}/g00.json`,
      JSON.stringify([
        {
          id: 'g00-q1',
          group: 0,
          question: 'How do I change the colour theme?',
          api: 'same',
          pages: { old: ['web-layer/how-to/theme-your-app'], new: ['guides/ui/change-the-theme'] },
          facts: ['ui:theme'],
          removed: [],
          compile: false,
        },
      ]),
    );
    await Deno.writeTextFile(
      `${dir}/g01.json`,
      JSON.stringify([
        {
          id: 'g01-q1',
          group: 1,
          question: 'How do I run a Python script from a worker?',
          api: 'same',
          pages: {
            old: ['background-processing/polyglot-tasks'],
            new: ['guides/jobs/run-a-python-task'],
          },
          facts: ['defineTask'],
          removed: [],
          compile: true,
        },
      ]),
    );
    assertEquals((await loadQuestions(dir)).length, 2);
    assertEquals((await loadQuestions(dir, 1)).map((q) => q.id), ['g01-q1']);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('measure 3 and measure 4 return structured unavailable reports without calling any model', () => {
  const m3 = unavailableModelReport();
  assertEquals(m3.available, false);
  assertEquals(m3.role, 'docs_reader');
  assertEquals(m3.maxToolCalls, 6);

  const m4 = unavailableTaskReport();
  assertEquals(m4.available, false);
  assertEquals(AGENT_TASKS.length, 6);
  assertEquals(m4.tasks.map((t) => t.id), ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']);
});

Deno.test('open benchmark questions have 8 valid entries per group across g00 to g13', async () => {
  const dir = new URL('../benchmarks/questions', import.meta.url).pathname;
  const questions = await loadQuestions(dir);
  assertEquals(questions.length, 112);
  for (let group = 0; group <= 13; group++) {
    const groupQuestions = questions.filter((q) => q.group === group);
    assertEquals(groupQuestions.length, 8, `group ${group} must have 8 open questions`);
  }
  for (const question of questions) {
    if (question.api === 'changed') {
      assertEquals(question.facts, [], `${question.id}: changed question facts must stay empty`);
      assertEquals(
        question.removed,
        [],
        `${question.id}: changed question removed must stay empty`,
      );
    } else {
      assert(question.facts.length > 0, `${question.id}: same question must list facts`);
    }
    assert(question.pages.new.length > 0, `${question.id}: must list expected new pages`);
  }
});

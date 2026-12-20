import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { corpusFromSnapshot, factMatches } from '../../../packages/mcp/benchmarks/agent-eval.ts';
import type { HardQuestion } from '../../../packages/mcp/benchmarks/extra-checks.ts';
import type { GuidanceResult } from '../../../packages/mcp/src/domain/docs/guidance-contract.ts';
import { guidanceDenies, hardEval, type HardOptions, readPresent, shuffle } from './hard-eval.ts';
import { type Judge, judgeModel, readJudgeEvents } from './judge.ts';
import { type Reader, readerModel } from './reader.ts';

const decision: HardQuestion = {
  id: 'private-decision',
  kind: 'decision',
  groups: [0],
  question: 'private-question one?',
  api: 'same',
  facts: [],
  removed: [],
  statements: ['r1', 'r2', 'r3', 'r4'].map((text) => ({ text, source: 'a.ts#a' })),
  wrong: ['w1'],
};
const missing: HardQuestion = {
  ...decision,
  id: 'private-missing',
  kind: 'not-available',
  question: 'private-question two?',
  statements: [],
  wrong: ['w2'],
};
const topics: HardQuestion = {
  ...decision,
  id: 'private-topics',
  kind: 'several-topics',
  groups: [0, 1, 2],
  question: 'private-question three?',
  facts: ['alpha'],
  statements: [],
  wrong: [],
};

const snapshot = { root: 'pages', documents: [], bySlug: new Map() };
const guidance = (confidence: string, excerpt = ''): GuidanceResult =>
  ({ confidence, recommendations: excerpt ? [{ excerpt }] : [] }) as unknown as GuidanceResult;

function options(dir: string, extra: Partial<HardOptions> = {}): HardOptions {
  return {
    corpusFromSnapshot,
    factMatches,
    new: snapshot,
    hard: [decision, missing, topics],
    dir,
    guidance: () => () => Promise.resolve(guidance('low')),
    ...extra,
  };
}

function models(contains: (statement: string, prompt: string) => boolean) {
  const prompts: string[] = [];
  let turns = 0;
  const reader: Reader = {
    model: 'reader',
    turn() {
      turns++;
      return Promise.resolve({ text: JSON.stringify({ answer: `alpha ${turns}` }), tokens: 10 });
    },
  };
  const judge: Judge = {
    model: 'judge',
    mark(prompt) {
      prompts.push(prompt);
      const { statements } = JSON.parse(prompt.split('\n').at(-1)!);
      const present = statements
        .filter((s: { text: string }) => contains(s.text, prompt))
        .map((s: { number: number }) => s.number);
      return Promise.resolve({ text: JSON.stringify({ present }), tokens: 5 });
    },
  };
  return { reader, judge, prompts, turns: () => turns };
}

async function inFolder(test: (dir: string) => Promise<void>) {
  const dir = await Deno.makeTempDir();
  try {
    await test(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

// deno-lint-ignore no-explicit-any
const run = (...args: Parameters<typeof hardEval>): Promise<any> => hardEval(...args);

Deno.test('a seed gives the same order again', () => {
  const values = Array.from({ length: 20 }, (_, i) => i);
  assertEquals(shuffle(values, 7), shuffle(values, 7));
  assert(shuffle(values, 7).join() !== shuffle(values, 8).join());
  assertEquals(shuffle(values, 7).sort((a, b) => a - b), values);
});

Deno.test('the numbers of the judge map to the original statements', () => {
  assertEquals(readPresent('{"present":[1,3,3]}', [2, 0, 1]), [1, 2]);
  for (const text of ['', '{}', '{"present":[0]}', '{"present":[4]}', '{"present":["1"]}']) {
    assertThrows(() => readPresent(text, [2, 0, 1]), Error, 'docs_judge');
  }
});

Deno.test('the judge comes from another vendor, and a failed run gives no marking', () => {
  assert(judgeModel() !== readerModel());
  const line = (event: unknown) => JSON.stringify(event) + '\n';
  const answer = line({ type: 'item.completed', item: { type: 'agent_message', text: '{}' } });
  const usage = line({ type: 'turn.completed', usage: { input_tokens: 7, output_tokens: 2 } });
  assertEquals(readJudgeEvents(`note\n${answer}${usage}`, 0), { text: '{}', tokens: 9 });
  for (const [out, code] of [[answer + usage, 1], [usage, 0], [answer, 0]] as const) {
    assertThrows(() => readJudgeEvents(out, code), Error, 'docs_judge');
  }
});

Deno.test('guidance denies a feature by its confidence or a sentence about the same topic', () => {
  const question = 'Can I send a message to a Kafka topic?';
  assert(guidanceDenies(question, guidance('low')));
  assert(guidanceDenies(question, guidance('high', 'NetScript has no adapter for a Kafka topic.')));
  assert(
    !guidanceDenies(question, guidance('high', 'Publish to a Kafka topic with this adapter.')),
  );
  assert(!guidanceDenies(question, guidance('high', 'A job does not start twice.')));
});

Deno.test('statements are points, a wrong statement takes them away, and a run resumes', () =>
  inFolder(async (dir) => {
    const good = models((s) => ['r1', 'r2'].includes(s) || s.startsWith('The answer says clearly'));
    assertEquals((await run(options(dir, { dryRun: true }), good.reader, good.judge)).pending, 15);
    const report = await run(options(dir), good.reader, good.judge);
    const [summary] = report.summaries;
    assertEquals(summary.decision.points, 0.5);
    assertEquals(summary.severalTopics, { questions: 1, passed: 1 });
    assertEquals(summary.notAvailable, { questions: 1, passed: 1, guidanceDenies: 1 });
    assertEquals(summary.cost.judgeTokens, 30);
    assertEquals([good.turns(), good.prompts.length], [9, 6]);
    assert(good.prompts.every((prompt) => !/"(?:side|run|id)"|\bnew\b|\bold\b/.test(prompt)));

    // The folder keeps the answers, the markings and the seed.
    const again = await run(options(dir, { countsOnly: true }), good.reader, good.judge);
    assertEquals(again.seed, report.seed);
    assertEquals([good.turns(), good.prompts.length], [9, 6]);
    assert(!JSON.stringify(again).includes('private-'));

    // Another seed marks again, in another order.
    const bad = models((s) => s.startsWith('r') || s.startsWith('w'));
    const refused = await run(options(dir, { seed: 1 }), good.reader, bad.judge);
    assertEquals(refused.summaries[0].decision.points, 0);
    assertEquals(refused.summaries[0].decision.answersWithWrongStatement, 3);
    assertEquals(refused.summaries[0].notAvailable.passed, 0);
    assertEquals(good.turns(), 9);

    const { seed, samples } = await run(options(dir, { sample: true }), good.reader, good.judge);
    assertEquals([seed, samples.length, samples[0].statements.length], [1, 1, 5]);
    assertEquals(Object.keys(samples[0]).sort(), ['answer', 'id', 'question', 'statements']);
    await assertRejects(
      () => run(options(dir, { sample: true, countsOnly: true }), good.reader, good.judge),
      Error,
      '--sample',
    );
  }));

Deno.test('more than 50 model runs need --yes', () =>
  inFolder(async (dir) => {
    const { reader, judge, turns } = models(() => false);
    const hard = Array.from(
      { length: 9 },
      (_, i) => ({ ...decision, id: `q${i}`, question: `${i}?` }),
    );
    await assertRejects(() => run(options(dir, { hard }), reader, judge), Error, '--yes');
    assertEquals(turns(), 0);
    assertEquals((await run(options(dir, { hard, yes: true }), reader, judge)).judge.pending, 27);
  }));

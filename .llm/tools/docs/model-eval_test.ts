import { assert, assertEquals, assertRejects } from '@std/assert';
import {
  corpusFromSnapshot,
  type DocQuestion,
  factMatches,
  snapshotDocsRoot,
} from '../../../packages/mcp/benchmarks/agent-eval.ts';
import { modelEval } from './model-eval.ts';
import { type Reader, readerModel } from './reader.ts';
import { gradeAnswer } from './grade-answer.ts';

const q: DocQuestion = {
  id: 'private-id',
  group: 0,
  question: 'private-question',
  facts: ['init'],
  removed: ['obsolete'],
  api: 'same',
  compile: false,
  pages: { old: ['a'], new: ['a'] },
};

Deno.test('reader checks facts, removed names, command tree, options and R1 compilation', async () => {
  const grade = (s: string, compile = false) => gradeAnswer({ ...q, compile }, s, factMatches);
  assert((await grade('netscript init app --db postgres')).passed);
  assert(
    (await grade('deno install --name netscript --global jsr:@netscript/cli\nnetscript init app'))
      .passed,
  );
  assert(
    (await grade(
      'Use netscript in CI via `deno install --name=netscript` (`netscript init app # -bad`).',
    ))
      .passed,
  );
  for (
    const s of [
      'Init',
      'init obsolete',
      'netscript init --bad-flag',
      'netscript invented init',
      'netscript plugin invented init',
      'netscript plugin update @example/init',
    ]
  ) assertEquals((await grade(s)).passed, false, s);
  assertEquals((await grade('init', true)).passed, false);
  assertEquals((await grade('init\n```ts\nconst n:number="oops";\n```', true)).passed, false);
  assert((await grade('init\n```ts\nexport const n:number=1;\n```', true)).passed);
});

Deno.test('reader resumes after a tool, caps calls, counts two passes, and keeps old runs until the model changes', async () => {
  assert(readerModel());
  const dir = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(dir + '/a.md', '# Sample\n\nprivate-result');
    const old = await snapshotDocsRoot(dir);
    const options = {
      dir,
      old,
      questions: [q, { ...q, id: 'changed', api: 'changed' as const }],
      corpusFromSnapshot,
      factMatches,
    };
    let turns = 0;
    const reader: Reader = {
      model: 'test',
      turn(prompt) {
        const { tools, remaining, history } = JSON.parse(prompt);
        assertEquals(tools.map((t: { name: string }) => t.name).sort(), [
          'find_guidance',
          'get_doc',
          'list_docs',
          'search_docs',
        ]);
        assert(!prompt.includes('obsolete'));
        if (++turns === 2) throw new Error('interrupted');
        if (turns === 3) assertEquals(history.length, 1);
        if (history.length) assert(!JSON.stringify(history).includes('private-result'));
        return Promise.resolve({
          tokens: 10,
          text: JSON.stringify(
            remaining
              ? { name: 'shell', arguments: {} }
              : { answer: turns < 20 ? 'init' : 'obsolete' },
          ),
        });
      },
    };
    assertEquals((await modelEval({ ...options, dryRun: true }, reader)).pending, 3);
    const many = {
      ...options,
      questions: Array.from({ length: 17 }, (_, id) => ({ ...q, id: String(id) })),
    };
    await assertRejects(() => modelEval(many, reader), Error, '--yes');
    assertEquals(turns, 0);
    await assertRejects(() => modelEval(options, reader), Error, 'interrupted');
    await assertRejects(
      () => modelEval({ ...options, countsOnly: true, sample: true }, reader),
      Error,
      '--sample',
    );
    const result = await modelEval({ ...options, countsOnly: true }, reader);
    assertEquals(turns, 22);
    assert(!JSON.stringify(result).includes('private-'));
    const [summary] = result.summaries as {
      all: Record<string, number>;
      same: Record<string, number>;
      changed: Record<string, number>;
    }[];
    assertEquals(summary!.same, summary!.all);
    assertEquals(summary!.changed.questions, 0);
    assertEquals(summary!.all.passed, 1);
    assertEquals(summary!.all.correct, 2);
    assertEquals(summary!.all.toolCalls, 18);
    assertEquals(summary!.all.tokens, 210);
    assertEquals((await modelEval({ ...options, sample: true }, reader)).samples, [{
      side: 'old',
      id: 'private-id',
      question: 'private-question',
      run: 1,
      answer: 'init',
    }]);
    assertEquals(turns, 22);
    const receipts = [];
    for await (const entry of Deno.readDir(dir)) {
      if (!entry.name.endsWith('.json')) continue;
      const receipt = JSON.parse(await Deno.readTextFile(dir + '/' + entry.name));
      assertEquals(receipt.model, reader.model);
      assert(Number.isFinite(Date.parse(receipt.date)));
      assert(receipt.minutes >= 0);
      assertEquals(receipt.toolCalls, 6);
      assertEquals(receipt.tokens, 70);
      receipts.push(receipt.answer);
    }
    assertEquals(receipts.sort(), ['init', 'init', 'obsolete']);
    assertEquals(
      (await modelEval({ ...options, dryRun: true }, { ...reader, model: 'different' })).pending,
      3,
    );
    assertEquals((await modelEval({ ...options, dryRun: true, new: old }, reader)).pending, 6);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

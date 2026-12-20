import { assert, assertEquals, assertRejects } from '@std/assert';
import { fromFileUrl } from '@std/path';
import type { HardQuestion } from '../benchmarks/extra-checks.ts';
import {
  asReaderQuestion,
  hardQuestionProblems,
  loadHardQuestions,
  openHardSetProblems,
} from '../benchmarks/hard-questions.ts';

const PATH = fromFileUrl(new URL('../benchmarks/questions/hard.json', import.meta.url));
const questions = await loadHardQuestions(PATH);
const faults = questions.flatMap((q) => q.fault ?? []);

Deno.test('the open set has 40 valid questions and one fault folder for each fault', () => {
  assertEquals(openHardSetProblems(questions, faults), []);
  assertEquals(openHardSetProblems(questions.slice(1), faults).length, 1);
  assertEquals(openHardSetProblems(questions, faults.slice(1)).length, 1);
});

Deno.test('a question with a missing or unused field is refused', () => {
  const of = (kind: HardQuestion['kind']) => questions.find((q) => q.kind === kind)!;
  const decision = of('decision');
  const broken: [string, unknown][] = [
    ['no list', {}],
    ['same id twice', [decision, decision]],
    ['unknown kind', [{ ...decision, kind: 'other' }]],
    ['unknown field', [{ ...decision, note: 'x' }]],
    ['no groups', [{ ...decision, groups: [] }]],
    ['group 14', [{ ...decision, groups: [14] }]],
    ['three statements', [{ ...decision, statements: decision.statements.slice(0, 3) }]],
    ['no source', [{ ...decision, statements: decision.statements.map(({ text }) => ({ text })) }]],
    ['no wrong statement', [{ ...decision, wrong: [] }]],
    ['facts in a decision', [{ ...decision, facts: ['a'] }]],
    ['fault without a folder', [{ ...of('fault'), fault: undefined }]],
    ['folder outside faults', [{ ...of('fault'), fault: '../questions' }]],
    ['two groups', [{ ...of('several-topics'), groups: [1, 2] }]],
    ['blank fact', [{ ...of('several-topics'), facts: [' '] }]],
  ];
  for (const [name, value] of broken) assert(hardQuestionProblems(value).length > 0, name);
});

Deno.test('a hard question runs when all its groups are complete', async () => {
  for (const group of [0, 4, 13]) {
    for (const q of await loadHardQuestions(PATH, group)) assert(Math.max(...q.groups) <= group);
  }
  assertEquals((await loadHardQuestions(PATH, 13)).length, 40);
  const several = questions.find((q) => q.kind === 'several-topics')!;
  assertEquals(asReaderQuestion(several).group, Math.max(...several.groups));
  await assertRejects(
    () => loadHardQuestions(PATH.replace('hard.json', 'g00.json')),
    Error,
    'not valid',
  );
});

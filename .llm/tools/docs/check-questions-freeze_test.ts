import { assert, assertEquals } from '@std/assert';
import type { DocQuestion } from '../../../packages/mcp/benchmarks/agent-eval.ts';
import { compareFrozenQuestions } from './check-questions-freeze.ts';

const baseQuestion: DocQuestion = {
  id: 'g00-q01',
  group: 0,
  question: 'How do I scaffold a new project?',
  api: 'same',
  pages: { old: ['quickstart'], new: ['start/create-a-project'] },
  facts: ['netscript init'],
  removed: [],
  compile: false,
};

Deno.test('compareFrozenQuestions allows unchanged questions and filling in changed facts', () => {
  const updatedFacts: DocQuestion = { ...baseQuestion, facts: ['netscript init', 'aspire:start'] };
  assertEquals(compareFrozenQuestions([baseQuestion], [updatedFacts], 'g00.json'), []);
});

Deno.test('compareFrozenQuestions rejects edited wording and deleted questions', () => {
  const edited: DocQuestion = { ...baseQuestion, question: 'How do I create an app?' };
  const editProblems = compareFrozenQuestions([baseQuestion], [edited], 'g00.json');
  assertEquals(editProblems.length, 1);
  assert(editProblems[0].message.includes('text changed'));

  const deleteProblems = compareFrozenQuestions([baseQuestion], [], 'g00.json');
  assertEquals(deleteProblems.length, 1);
  assert(deleteProblems[0].message.includes('was deleted'));
});

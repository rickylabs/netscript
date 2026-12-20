/**
 * Hard questions: decisions, faults, several topics at once and features that do not exist.
 *
 * The open set is `questions/hard.json`. The held-out set has the same format.
 */
import type { DocFact, DocQuestion } from './agent-eval.ts';
import type { HardQuestion } from './extra-checks.ts';

export type HardKind = HardQuestion['kind'];

/** Number of questions of each kind in `questions/hard.json`. */
export const OPEN_HARD_COUNTS: Readonly<Record<HardKind, number>> = Object.freeze({
  'decision': 13,
  'fault': 11,
  'several-topics': 8,
  'not-available': 8,
});

const KEYS = [
  'id',
  'kind',
  'groups',
  'question',
  'api',
  'facts',
  'removed',
  'statements',
  'wrong',
  'fault',
  'denial',
];

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isText);

/** List what is wrong in a set of hard questions. An empty list means that the set is valid. */
export function hardQuestionProblems(value: unknown): string[] {
  if (!Array.isArray(value)) return ['The file has to be a JSON array of hard questions.'];
  const problems: string[] = [];
  const seen = new Set<string>();
  value.forEach((entry: unknown, index) => {
    const q = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    const name = isText(q.id) ? `Question "${q.id}"` : `Entry ${index + 1}`;
    const check = (ok: boolean, message: string) => {
      if (!ok) problems.push(`${name}: ${message}`);
    };
    check(isText(q.id), '`id` has to be a text.');
    check(!isText(q.id) || !seen.has(q.id), 'the `id` is used twice.');
    if (isText(q.id)) seen.add(q.id);
    const unknown = Object.keys(q).filter((key) => !KEYS.includes(key));
    check(unknown.length === 0, `unknown fields: ${unknown.join(', ')}.`);
    const kind = q.kind as HardKind;
    if (!Object.hasOwn(OPEN_HARD_COUNTS, String(q.kind))) {
      check(false, `\`kind\` has to be one of ${Object.keys(OPEN_HARD_COUNTS).join(', ')}.`);
      return;
    }
    const groups = Array.isArray(q.groups) ? q.groups : [];
    check(
      groups.length > 0 && new Set(groups).size === groups.length &&
        groups.every((group) => Number.isInteger(group) && group >= 0 && group <= 13),
      '`groups` needs different numbers from 0 to 13.',
    );
    check(isText(q.question), '`question` has to be a text.');
    check(q.api === 'same' || q.api === 'changed', '`api` has to be "same" or "changed".');
    check(isTextList(q.removed), '`removed` has to be a list of names.');
    const facts = Array.isArray(q.facts) ? q.facts : null;
    check(
      facts !== null &&
        facts.every((fact) => isText(fact) || (isTextList(fact) && fact.length > 0)),
      '`facts` has to be a list of texts or lists of alternatives.',
    );
    const statements = Array.isArray(q.statements) ? q.statements as Record<string, unknown>[] : [];
    check(
      Array.isArray(q.statements) &&
        statements.every((statement) => isText(statement?.text) && isText(statement?.source)),
      '`statements` needs a `text` and a `source` in each entry.',
    );
    const wrong = isTextList(q.wrong) ? q.wrong : [];
    check(isTextList(q.wrong), '`wrong` has to be a list of statements.');

    const byFacts = kind === 'fault' || kind === 'several-topics';
    check(
      byFacts === Boolean(facts?.length),
      byFacts ? '`facts` is empty.' : '`facts` is not used.',
    );
    check(byFacts !== wrong.length > 0, byFacts ? '`wrong` is not used.' : '`wrong` is empty.');
    check(
      kind === 'decision'
        ? statements.length >= 4 && statements.length <= 6
        : statements.length === 0,
      kind === 'decision' ? 'a decision needs 4 to 6 statements.' : '`statements` is not used.',
    );
    check(
      kind !== 'several-topics' || groups.length >= 3,
      'a question over several topics needs at least 3 groups.',
    );
    check(
      kind === 'fault' ? isText(q.fault) && /^[a-z0-9-]+$/.test(q.fault) : q.fault === undefined,
      kind === 'fault' ? '`fault` has to name a folder.' : '`fault` is not used.',
    );
    if (kind === 'not-available') {
      const denial = typeof q.denial === 'object' && q.denial !== null
        ? q.denial as Record<string, unknown>
        : null;
      const denialKeys = denial
        ? Object.keys(denial).filter((k) => k !== 'subject' && k !== 'phrases')
        : [];
      check(
        denial !== null &&
          denialKeys.length === 0 &&
          isTextList(denial.subject) &&
          denial.subject.length > 0 &&
          (denial.phrases === undefined ||
            (isTextList(denial.phrases) && denial.phrases.length > 0)),
        '`denial` needs a non-empty `subject` list and optional non-empty `phrases` list.',
      );
    } else {
      check(q.denial === undefined, '`denial` is used only for `not-available` questions.');
    }
  });
  return problems;
}

/** Check the open set: the number of questions of each kind and one folder for each fault. */
export function openHardSetProblems(value: unknown, faultFolders: readonly string[]): string[] {
  const problems = hardQuestionProblems(value);
  if (problems.length > 0) return problems;
  const questions = value as HardQuestion[];
  for (const [kind, count] of Object.entries(OPEN_HARD_COUNTS)) {
    const found = questions.filter((question) => question.kind === kind).length;
    if (found !== count) {
      problems.push(`The set needs ${count} questions "${kind}" and has ${found}.`);
    }
  }
  const named = questions.flatMap((question) => question.fault ?? []).sort();
  if (JSON.stringify(named) !== JSON.stringify([...faultFolders].sort())) {
    problems.push(
      `Each fault question needs its own folder. Questions name ${named.join(', ')}. ` +
        `The folders are ${[...faultFolders].sort().join(', ')}.`,
    );
  }
  return problems;
}

/** Load a set. With `group`, only the questions whose groups are all complete after that group. */
export async function loadHardQuestions(path: string, group?: number): Promise<HardQuestion[]> {
  const value: unknown = JSON.parse(await Deno.readTextFile(path));
  const problems = hardQuestionProblems(value);
  if (problems.length > 0) throw new Error(`${path} is not valid.\n${problems.join('\n')}`);
  return (value as HardQuestion[])
    .filter((question) => group === undefined || question.groups.every((each) => each <= group));
}

/** The form in which the reader gets a hard question. It belongs to the last of its groups. */
export function asReaderQuestion(question: HardQuestion): DocQuestion {
  const facts: readonly DocFact[] = question.facts;
  return {
    id: question.id,
    group: Math.max(...question.groups),
    question: question.question,
    api: question.api,
    pages: { old: [], new: [] },
    facts,
    removed: question.removed,
    compile: false,
  };
}

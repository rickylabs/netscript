import { assert, assertEquals } from '@std/assert';
import { join } from '@std/path';
import { type DocQuestion, loadQuestions } from '../../../packages/mcp/benchmarks/agent-eval.ts';
import { loadHardQuestions } from '../../../packages/mcp/benchmarks/hard-questions.ts';
import { checkCopy } from './copy-policy.ts';
import {
  compareFrozenQuestions,
  findJsonIdLines,
  runFreezeCheck,
  sourceProblems,
} from './check-questions-freeze.ts';

const sameQuestion: DocQuestion = {
  id: 'g00-q01',
  group: 0,
  question: 'How do I scaffold a new project?',
  api: 'same',
  pages: { old: ['quickstart'], new: ['start/create-a-project'] },
  facts: ['netscript init'],
  removed: [],
  compile: false,
};

const pendingChangedQuestion: DocQuestion = {
  id: 'g00-q02',
  group: 0,
  question: 'How do I wire the updated contract builder?',
  api: 'changed',
  pages: { old: ['services-sdk/contracts'], new: ['guides/services/create-a-service'] },
  facts: [],
  removed: [],
  compile: true,
};

Deno.test('compareFrozenQuestions permits only the pending changed-API transition to populated keys', () => {
  // Unchanged same-API and pending->populated changed-API transition both pass.
  const populatedChanged: DocQuestion = {
    ...pendingChangedQuestion,
    facts: ['defineContract', 'createHandler'],
    removed: ['legacyCreateContract'],
  };
  assertEquals(
    compareFrozenQuestions(
      [sameQuestion, pendingChangedQuestion],
      [sameQuestion, populatedChanged],
      'g00.json',
    ),
    [],
  );

  // Editing an already-populated changed-API question fails.
  const editedAgain: DocQuestion = {
    ...populatedChanged,
    facts: ['defineContract'],
  };
  const secondEditProblems = compareFrozenQuestions(
    [populatedChanged],
    [editedAgain],
    'g00.json',
  );
  assertEquals(secondEditProblems.length, 1);
  assert(secondEditProblems[0]!.message.includes('changed facts'));
});

Deno.test('compareFrozenQuestions rejects edits to any frozen field on a same-API question and reports real lines', () => {
  const mutated: DocQuestion = {
    id: 'g00-q01',
    group: 1,
    question: 'How do I create an app?',
    api: 'changed',
    pages: { old: ['other-old'], new: ['other-new'] },
    facts: ['netscript init', 'extra'],
    removed: ['oldThing'],
    compile: true,
  };
  const raw = JSON.stringify([pendingChangedQuestion, mutated], null, 2);
  const lineMap = findJsonIdLines(raw);
  const problems = compareFrozenQuestions([sameQuestion], [mutated], 'g00.json', lineMap);
  assertEquals(problems.length, 8);
  assert(problems.every((p) => p.line > 1), 'expected real line numbers > 1 for second JSON entry');

  const deleteProblems = compareFrozenQuestions([sameQuestion], [], 'g00.json');
  assertEquals(deleteProblems.length, 1);
  assert(deleteProblems[0]!.message.includes('was deleted'));
});

async function git(cwd: string, args: readonly string[]): Promise<void> {
  const out = await new Deno.Command('git', {
    args: [...args],
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (!out.success) {
    throw new Error(`git ${args.join(' ')} failed: ${new TextDecoder().decode(out.stderr)}`);
  }
}

Deno.test('runFreezeCheck resolves merge-base, fails closed on missing refs, and enforces freeze in a real git repo', async () => {
  const repo = await Deno.makeTempDir();
  try {
    await git(repo, ['init', '-b', 'next']);
    await git(repo, ['config', 'user.email', 'test@example.com']);
    await git(repo, ['config', 'user.name', 'Test User']);
    await Deno.writeTextFile(join(repo, 'README.md'), 'init\n');
    await git(repo, ['add', 'README.md']);
    await git(repo, ['commit', '-m', 'init']);

    // Missing ref MUST fail closed (never PASS).
    const missingRef = await runFreezeCheck({ repoRoot: repo, baseRef: 'non-existing-review-ref' });
    assertEquals(missingRef.ok, false);
    assert(missingRef.message.includes('not found'));

    // Feature branch introducing questions for the first time passes.
    await git(repo, ['checkout', '-b', 'feat/add-questions']);
    const qDir = join(repo, 'packages/mcp/benchmarks/questions');
    await Deno.mkdir(qDir, { recursive: true });
    const qFile = join(qDir, 'g00.json');
    await Deno.writeTextFile(
      qFile,
      JSON.stringify([sameQuestion, pendingChangedQuestion], null, 2),
    );
    const protectedFiles = [
      join(qDir, 'extra/g00.json'),
      join(qDir, 'hard.json'),
      join(qDir, '../faults/demo/output.txt'),
    ];
    await Deno.mkdir(join(qDir, 'extra'));
    await Deno.mkdir(join(qDir, '../faults/demo'), { recursive: true });
    for (const f of protectedFiles) await Deno.writeTextFile(f, '[]');
    await git(repo, ['add', qFile, ...protectedFiles]);
    await git(repo, ['commit', '-m', 'introduce questions']);

    const intro = await runFreezeCheck({ repoRoot: repo, baseRef: 'next' });
    assertEquals(intro.ok, true);
    assert(intro.message.includes('initial introduction'));

    // Merge into next, then branch off to test edits.
    await git(repo, ['checkout', 'next']);
    await git(repo, ['merge', '--ff-only', 'feat/add-questions']);
    await git(repo, ['checkout', '-b', 'feat/edit-questions']);

    for (const f of protectedFiles) {
      await Deno.writeTextFile(f, '[1]');
      assertEquals((await runFreezeCheck({ repoRoot: repo, baseRef: 'next' })).ok, false, f);
      await Deno.writeTextFile(f, '[]');
    }
    // Post-merge add, delete, and symlink replacement under extra/ must all fail closed.
    const addedExtra = join(qDir, 'extra/g01.json');
    await Deno.writeTextFile(addedExtra, '[]');
    assertEquals((await runFreezeCheck({ repoRoot: repo, baseRef: 'next' })).ok, false, 'add');
    await Deno.remove(addedExtra);

    await Deno.remove(protectedFiles[0]!);
    assertEquals((await runFreezeCheck({ repoRoot: repo, baseRef: 'next' })).ok, false, 'delete');
    await Deno.symlink(qFile, protectedFiles[0]!);
    assertEquals((await runFreezeCheck({ repoRoot: repo, baseRef: 'next' })).ok, false, 'symlink');
    await Deno.remove(protectedFiles[0]!);
    await Deno.writeTextFile(protectedFiles[0]!, '[]');
    // Completing pending changed-API facts passes.
    const completedChanged: DocQuestion = {
      ...pendingChangedQuestion,
      facts: ['defineContract'],
      removed: ['legacyContract'],
    };
    await Deno.writeTextFile(
      qFile,
      JSON.stringify([sameQuestion, completedChanged], null, 2),
    );
    const allowedTransition = await runFreezeCheck({ repoRoot: repo, baseRef: 'next' });
    assertEquals(allowedTransition.ok, true);

    // Mutating same-API facts fails with exact line number.
    const badSame: DocQuestion = {
      ...sameQuestion,
      facts: ['netscript init', 'tampered'],
    };
    await Deno.writeTextFile(
      qFile,
      JSON.stringify([badSame, completedChanged], null, 2),
    );
    const rejected = await runFreezeCheck({ repoRoot: repo, baseRef: 'next' });
    assertEquals(rejected.ok, false);
    assertEquals(rejected.problems.length, 1);
    assert(rejected.problems[0]!.line > 1);

    // Approved mode (CI maintainer label) permits the change.
    const approved = await runFreezeCheck({ repoRoot: repo, baseRef: 'next', approved: true });
    assertEquals(approved.ok, true);

    // Restore valid g00.json, then test: new ID, duplicate ID, new file, deleted file, blank facts.
    await Deno.writeTextFile(
      qFile,
      JSON.stringify([sameQuestion, pendingChangedQuestion], null, 2),
    );

    // New ID added to an existing file must be refused.
    const extraQuestion: DocQuestion = { ...sameQuestion, id: 'g00-q99' };
    await Deno.writeTextFile(
      qFile,
      JSON.stringify([sameQuestion, pendingChangedQuestion, extraQuestion], null, 2),
    );
    const addedId = await runFreezeCheck({ repoRoot: repo, baseRef: 'next' });
    assertEquals(addedId.ok, false, 'new question ID must be refused');
    assert(addedId.problems.some((p) => p.id === 'g00-q99'));

    // Duplicate ID in the same file must be refused.
    await Deno.writeTextFile(
      qFile,
      JSON.stringify([sameQuestion, sameQuestion, pendingChangedQuestion], null, 2),
    );
    const dupId = await runFreezeCheck({ repoRoot: repo, baseRef: 'next' });
    assertEquals(dupId.ok, false, 'duplicate question ID must be refused');
    assert(dupId.problems.some((p) => /duplicate/i.test(p.message)));

    // Pending changed question with only removed (no facts) or blank facts must be refused.
    await Deno.writeTextFile(
      qFile,
      JSON.stringify(
        [
          sameQuestion,
          { ...pendingChangedQuestion, facts: [], removed: ['legacyOnly'] },
        ],
        null,
        2,
      ),
    );
    const emptyFactsTransition = await runFreezeCheck({ repoRoot: repo, baseRef: 'next' });
    assertEquals(emptyFactsTransition.ok, false, 'transition without real facts must be refused');

    await Deno.writeTextFile(
      qFile,
      JSON.stringify(
        [
          sameQuestion,
          { ...pendingChangedQuestion, facts: ['   '], removed: [] },
        ],
        null,
        2,
      ),
    );
    const blankFactsTransition = await runFreezeCheck({ repoRoot: repo, baseRef: 'next' });
    assertEquals(blankFactsTransition.ok, false, 'transition with blank facts must be refused');

    // New file added to questions directory must be refused.
    await Deno.writeTextFile(
      qFile,
      JSON.stringify([sameQuestion, pendingChangedQuestion], null, 2),
    );
    const extraFile = join(qDir, 'g99.json');
    await Deno.writeTextFile(extraFile, JSON.stringify([extraQuestion], null, 2));
    const addedFile = await runFreezeCheck({ repoRoot: repo, baseRef: 'next' });
    assertEquals(addedFile.ok, false, 'new question file must be refused');
    assert(addedFile.problems.some((p) => p.file.endsWith('g99.json')));
    await Deno.remove(extraFile);

    // Deleted file must be refused.
    await Deno.remove(qFile);
    const deletedFile = await runFreezeCheck({ repoRoot: repo, baseRef: 'next' });
    assertEquals(deletedFile.ok, false, 'deleted question file must be refused');
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test('all 112 open benchmark questions pass copy-policy with zero findings', async () => {
  const qDir = new URL('../../../packages/mcp/benchmarks/questions', import.meta.url).pathname;
  const questions = await loadQuestions(qDir);
  assertEquals(questions.length, 112);
  const failures: string[] = [];
  for (const q of questions) {
    const findings = [q.question, ...(q.extra?.wordings ?? []).map((w) => w.question)].flatMap(
      (text) => checkCopy(text),
    );
    if (findings.length > 0) {
      failures.push(`${q.id}: ${findings.map((f) => f.rule).join(',')}`);
    }
  }
  assertEquals(failures, []);
});

const HARD =
  new URL('../../../packages/mcp/benchmarks/questions/hard.json', import.meta.url).pathname;

Deno.test('the 40 hard questions pass copy-policy with zero findings', async () => {
  const failures = (await loadHardQuestions(HARD)).flatMap((q) =>
    [q.question, ...q.statements.map((statement) => statement.text), ...q.wrong]
      .flatMap((text) => checkCopy(text).map((finding) => `${q.id}: ${finding.rule}`))
  );
  assertEquals(failures, []);
});

Deno.test('a statement needs a source that is in the repository', async () => {
  const repo = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(repo, 'a.ts'), 'const limit =\n  5;\n');
    const [decision] = (await loadHardQuestions(HARD)).filter((q) => q.kind === 'decision');
    const problems = (source: string) =>
      sourceProblems([{ ...decision!, statements: [{ text: 'The limit is 5.', source }] }], repo);
    assertEquals(await problems('a.ts#const limit = 5;'), []);
    for (
      const source of [
        'a.ts#const limit = 6;',
        'b.ts#const limit = 5;',
        'a.ts',
        'a.ts#',
        '../outside.ts#x',
        '/etc/hosts#localhost',
      ]
    ) {
      assertEquals((await problems(source)).length, 1, source);
    }
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test('the hard questions and their faults are added once, complete, and then frozen', async () => {
  const repo = await Deno.makeTempDir();
  const benchmarks = join(repo, 'packages/mcp/benchmarks');
  const hard = join(benchmarks, 'questions/hard.json');
  const check = async () => (await runFreezeCheck({ repoRoot: repo, baseRef: 'next' })).ok;
  try {
    await Deno.mkdir(join(benchmarks, 'questions'), { recursive: true });
    await git(repo, ['init', '-b', 'next']);
    await git(repo, ['config', 'user.email', 'test@example.com']);
    await git(repo, ['config', 'user.name', 'Test User']);
    await Deno.writeTextFile(hard, '[]\n');
    await git(repo, ['add', '.']);
    await git(repo, ['commit', '-m', 'empty set']);
    await git(repo, ['checkout', '-b', 'feat/hard']);

    const questions = (await loadHardQuestions(HARD)).map((q) => ({
      ...q,
      statements: q.statements.map(({ text }) => ({ text, source: 'source.md#A fact.' })),
    }));
    const write = (value: unknown) => Deno.writeTextFile(hard, JSON.stringify(value, null, 2));
    await Deno.writeTextFile(join(repo, 'source.md'), 'A fact.\n');
    await write(questions);
    const folders = questions.flatMap((q) => q.fault ?? []);
    for (const folder of folders) {
      await Deno.mkdir(join(benchmarks, 'faults', folder), { recursive: true });
      await Deno.writeTextFile(join(benchmarks, 'faults', folder, 'trigger.sh'), 'true\n');
      await Deno.writeTextFile(join(benchmarks, 'faults', folder, 'output.txt'), 'exit 1\n');
    }
    assertEquals(await check(), true);

    // An incomplete set is refused, also when the approval label is set.
    await write(questions.slice(1));
    assertEquals(await check(), false, '39 questions');
    const approved = await runFreezeCheck({ repoRoot: repo, baseRef: 'next', approved: true });
    assertEquals(approved.ok, false, 'approval of an invalid set');
    await write(
      questions.map((q, i) =>
        i ? q : { ...q, statements: q.statements.map((s) => ({ ...s, source: 'source.md#No.' })) }
      ),
    );
    assertEquals(await check(), false, 'a source that does not exist');
    await write(questions);
    const output = join(benchmarks, 'faults', folders[0]!, 'output.txt');
    await Deno.remove(output);
    assertEquals(await check(), false, 'a fault without output');
    await Deno.writeTextFile(output, '   \n');
    assertEquals(await check(), false, 'a fault with empty output');
    await Deno.writeTextFile(output, 'exit 1\n');
    const link = join(benchmarks, 'faults', folders[0]!, 'link.txt');
    await Deno.symlink(join(repo, 'source.md'), link);
    assertEquals(await check(), false, 'a symlink during introduction must be rejected');
    await Deno.remove(link);

    // Replacing a protected directory root itself with a symlink must also be rejected.
    const faultsDir = join(benchmarks, 'faults');
    const externalFaults = join(repo, 'external-faults');
    await Deno.rename(faultsDir, externalFaults);
    await Deno.symlink(externalFaults, faultsDir);
    const rootLink = await runFreezeCheck({ repoRoot: repo, baseRef: 'next' });
    assertEquals(rootLink.ok, false, 'a symlinked faults root must be rejected');
    assert(rootLink.problems.some((p) => p.value === 'symlink' && p.file.endsWith('/faults')));
    await Deno.remove(faultsDir);
    await Deno.rename(externalFaults, faultsDir);

    await git(repo, ['add', '.']);
    await git(repo, ['commit', '-m', 'hard questions']);
    await git(repo, ['checkout', 'next']);
    await git(repo, ['merge', '--ff-only', 'feat/hard']);
    await git(repo, ['checkout', '-b', 'feat/edit']);

    // From now on every change is refused, even when the set stays valid.
    await write(questions.map((q, i) => i ? q : { ...q, question: `${q.question} Really?` }));
    assertEquals(await check(), false, 'another wording');
    await write([]);
    assertEquals(await check(), false, 'an empty set');
    await write(questions);
    await Deno.writeTextFile(output, 'exit 0\n');
    assertEquals(await check(), false, 'another output');
    await Deno.writeTextFile(output, 'exit 1\n');
    const added = join(benchmarks, 'faults', folders[0]!, 'note.txt');
    await Deno.writeTextFile(added, 'a hint\n');
    assertEquals(await check(), false, 'a new file');
    await Deno.remove(added);
    await git(repo, ['commit', '--allow-empty', '-m', 'no change']);
    assertEquals(await check(), true);
    await Deno.remove(join(benchmarks, 'faults'), { recursive: true });
    assertEquals(await check(), false, 'no faults');
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

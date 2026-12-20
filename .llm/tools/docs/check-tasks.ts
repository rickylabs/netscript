/**
 * Check the hidden test of each task: it has to fail without a solution and with a wrong one, and pass with
 * the right one. No model runs.
 *
 * Usage: deno task docs:tasks:check [<task> ...] [--verbose]
 *
 * Exit codes: 0 = every test tells the two apart; 1 = a test does not; 2 = wrong usage.
 */
import { createExampleWorkspace } from './example-workspace.ts';
import { gradeTask, loadTask, prepareTask, solveTask, taskIds } from './tasks.ts';

const SOLUTIONS = ['none', 'wrong', 'reference'] as const;

async function grade(id: string, solution: (typeof SOLUTIONS)[number]) {
  const task = await loadTask(id);
  const workspace = await createExampleWorkspace();
  try {
    await prepareTask(task, workspace.root);
    if (solution !== 'none') await solveTask(task, workspace.root, solution);
    return await gradeTask(task, workspace);
  } finally {
    await workspace.remove();
  }
}

async function main(args: readonly string[]): Promise<number> {
  const asked = args.filter((arg) => arg !== '--' && arg !== '--verbose');
  const ids = await taskIds();
  const unknown = asked.find((id) => !ids.includes(id));
  if (unknown) {
    console.error(`Unknown task "${unknown}". Use one of: ${ids.join(', ')}.`);
    return 2;
  }
  let failures = 0;
  for (const id of asked.length ? asked : ids) {
    const grades = await Promise.all(SOLUTIONS.map((solution) => grade(id, solution)));
    for (const [index, { passed, stage, output }] of grades.entries()) {
      const solution = SOLUTIONS[index]!;
      const expectedBehavioralFailure = solution === 'reference'
        ? passed
        : !passed && stage === 'test' &&
          (solution !== 'wrong' || output.includes('One email was expected'));
      const ok = expectedBehavioralFailure;
      if (!ok) failures++;
      console.log(
        `${id}, solution ${solution}: stage=${stage}, the test ${passed ? 'passes' : 'fails'}${
          ok ? '' : ' (wrong)'
        }`,
      );
      if (!ok || args.includes('--verbose')) console.error(output);
    }
  }
  return failures ? 1 : 0;
}

if (import.meta.main) Deno.exit(await main(Deno.args));

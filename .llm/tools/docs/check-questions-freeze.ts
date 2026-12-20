/**
 * Verify that committed benchmark questions under `packages/mcp/benchmarks/questions/` are not
 * edited or deleted relative to a Git base ref without explicit maintainer approval.
 *
 * Usage:
 *   deno task docs:questions:check [--base <ref>] [--allow-edit]
 *
 * Exit codes: 0 = no unapproved edits or deletions; 1 = edited or deleted question found; 2 = wrong usage.
 */
import { fromFileUrl, join, resolve } from 'jsr:@std/path@^1';
import type { DocQuestion } from '../../../packages/mcp/benchmarks/agent-eval.ts';

export interface QuestionFreezeProblem {
  readonly file: string;
  readonly id: string;
  readonly message: string;
}

/** Compare base questions against head questions and report edits or deletions. */
export function compareFrozenQuestions(
  baseQuestions: readonly DocQuestion[],
  headQuestions: readonly DocQuestion[],
  file: string,
): QuestionFreezeProblem[] {
  const problems: QuestionFreezeProblem[] = [];
  const headById = new Map(headQuestions.map((q) => [q.id, q]));

  for (const base of baseQuestions) {
    const current = headById.get(base.id);
    if (!current) {
      problems.push({
        file,
        id: base.id,
        message:
          `Question "${base.id}" was deleted. Restore it or apply the maintainer approval label before merging.`,
      });
      continue;
    }
    if (current.question !== base.question) {
      problems.push({
        file,
        id: base.id,
        message: `Question "${base.id}" text changed from ${JSON.stringify(base.question)} to ${
          JSON.stringify(current.question)
        }. Keep question wording frozen unless maintainer approval is set.`,
      });
    }
  }
  return problems;
}

const REPO_ROOT = resolve(fromFileUrl(new URL('../../..', import.meta.url)));
const QUESTIONS_REL_DIR = 'packages/mcp/benchmarks/questions';

async function gitOutput(args: readonly string[]): Promise<{ ok: boolean; stdout: string }> {
  const out = await new Deno.Command('git', {
    args: [...args],
    cwd: REPO_ROOT,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  return { ok: out.success, stdout: new TextDecoder().decode(out.stdout) };
}

async function main(args: readonly string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      [
        'Check that open benchmark questions are not edited or deleted without maintainer approval.',
        '',
        'Usage:',
        '  deno task docs:questions:check [--base <ref>] [--allow-edit]',
        '',
        'Options:',
        '  --base <ref>   Git ref to compare against (default: origin/next)',
        '  --allow-edit   Permit edits/deletions when maintainer approval is present',
        '  --help, -h     Print this help',
      ].join('\n'),
    );
    return 0;
  }

  let baseRef = 'origin/next';
  let allowEdit = Deno.env.get('DOCS_QUESTIONS_APPROVED') === '1';
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '--base') {
      baseRef = args[++i] ?? '';
      if (!baseRef) {
        console.error('Missing Git ref after --base. Pass a branch or commit hash.');
        return 2;
      }
    } else if (arg === '--allow-edit') {
      allowEdit = true;
    } else {
      console.error(`Unknown option "${arg}". Run with --help to list valid options.`);
      return 2;
    }
  }

  const listed = await gitOutput([
    'ls-tree',
    '-r',
    '--name-only',
    baseRef,
    '--',
    QUESTIONS_REL_DIR,
  ]);
  if (!listed.ok) {
    console.log(`PASS: ${QUESTIONS_REL_DIR} not present at ${baseRef}.`);
    return 0;
  }

  const baseFiles = listed.stdout.split('\n').filter((line) => line.endsWith('.json')).sort();
  if (baseFiles.length === 0) {
    console.log(`PASS: no frozen question files existed at ${baseRef}.`);
    return 0;
  }

  const problems: QuestionFreezeProblem[] = [];
  for (const relFile of baseFiles) {
    const baseShow = await gitOutput(['show', `${baseRef}:${relFile}`]);
    if (!baseShow.ok) continue;
    const baseQuestions = JSON.parse(baseShow.stdout) as DocQuestion[];
    let headQuestions: DocQuestion[] = [];
    try {
      headQuestions = JSON.parse(
        await Deno.readTextFile(join(REPO_ROOT, relFile)),
      ) as DocQuestion[];
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
    problems.push(...compareFrozenQuestions(baseQuestions, headQuestions, relFile));
  }

  if (problems.length > 0 && !allowEdit) {
    for (const problem of problems) {
      console.error(`${problem.file}:1 ${problem.message}`);
    }
    console.error(
      `FAIL: ${problems.length} frozen question change${
        problems.length === 1 ? '' : 's'
      } detected without maintainer approval.`,
    );
    return 1;
  }

  const note = problems.length > 0 ? ` (${problems.length} approved edits allowed)` : '';
  console.log(`PASS: checked ${baseFiles.length} frozen question files against ${baseRef}${note}.`);
  return 0;
}

if (import.meta.main) {
  Deno.exit(await main(Deno.args));
}

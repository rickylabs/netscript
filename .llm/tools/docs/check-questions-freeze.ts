/**
 * Verify that committed benchmark questions under `packages/mcp/benchmarks/questions/` are not
 * edited or deleted relative to the Git merge base without maintainer label approval.
 *
 * Usage:
 *   deno task docs:questions:check [--base <ref>] [--repo <dir>]
 *
 * Exit codes: 0 = no unapproved edits or deletions; 1 = violation or Git error; 2 = wrong usage.
 */
import { fromFileUrl, isAbsolute, join, relative, resolve } from '@std/path';
import type { DocFact, DocQuestion } from '../../../packages/mcp/benchmarks/agent-eval.ts';
import type { HardQuestion } from '../../../packages/mcp/benchmarks/extra-checks.ts';
import { openHardSetProblems } from '../../../packages/mcp/benchmarks/hard-questions.ts';

export interface QuestionFreezeProblem {
  readonly file: string;
  readonly line: number;
  readonly id: string;
  readonly value: string;
  readonly message: string;
}

export interface FreezeCheckOptions {
  readonly repoRoot?: string;
  readonly baseRef?: string;
  readonly approved?: boolean;
}

export interface FreezeCheckResult {
  readonly ok: boolean;
  readonly compareCommit: string | null;
  readonly checkedFiles: number;
  readonly problems: readonly QuestionFreezeProblem[];
  readonly message: string;
}

function normalizeFact(fact: DocFact): string {
  return typeof fact === 'string' ? JSON.stringify(fact) : JSON.stringify([...fact]);
}

function factsEqual(a: readonly DocFact[], b: readonly DocFact[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (normalizeFact(a[i]!) !== normalizeFact(b[i]!)) return false;
  }
  return true;
}

function stringsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function compareCodePoints(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function hasRealFacts(facts: readonly DocFact[]): boolean {
  if (facts.length === 0) return false;
  return facts.every((entry) => {
    if (typeof entry === 'string') return entry.trim().length > 0;
    if (Array.isArray(entry)) {
      return entry.length > 0 &&
        entry.every((alt) => typeof alt === 'string' && alt.trim().length > 0);
    }
    return false;
  });
}

function hasValidRemovedEntries(removed: readonly string[]): boolean {
  return removed.every((entry) => typeof entry === 'string' && entry.trim().length > 0);
}

/** Map each question `id` in a JSON file to its 1-based line number. */
export function findJsonIdLines(rawJson: string): ReadonlyMap<string, number> {
  const lines = rawJson.split('\n');
  const map = new Map<string, number>();
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i]!.match(/"id"\s*:\s*"([^"]+)"/);
    if (match && !map.has(match[1]!)) {
      map.set(match[1]!, i + 1);
    }
  }
  return map;
}

/**
 * Compare base questions against head questions across membership and all fields.
 *
 * The only unapproved mutation allowed is the one-way transition for a `changed` question whose
 * base `facts` and `removed` arrays were both empty (pending) to populated keys at group approval.
 */
export function compareFrozenQuestions(
  baseQuestions: readonly DocQuestion[],
  headQuestions: readonly DocQuestion[],
  file: string,
  headLineById: ReadonlyMap<string, number> = new Map(),
): QuestionFreezeProblem[] {
  const problems: QuestionFreezeProblem[] = [];
  const baseById = new Map(baseQuestions.map((q) => [q.id, q]));
  const headById = new Map<string, DocQuestion>();

  for (const current of headQuestions) {
    const line = headLineById.get(current.id) ?? 1;
    if (headById.has(current.id)) {
      problems.push({
        file,
        line,
        id: current.id,
        value: current.id,
        message:
          `Duplicate question id "${current.id}" in ${file}. Every question id must appear once.`,
      });
      continue;
    }
    headById.set(current.id, current);
    if (!baseById.has(current.id)) {
      problems.push({
        file,
        line,
        id: current.id,
        value: current.id,
        message:
          `Question "${current.id}" was added. Remove it or apply the maintainer approval label in CI.`,
      });
    }
  }

  for (const base of baseQuestions) {
    const current = headById.get(base.id);
    if (!current) {
      problems.push({
        file,
        line: 1,
        id: base.id,
        value: base.id,
        message:
          `Question "${base.id}" was deleted. Restore it or apply the maintainer approval label in CI.`,
      });
      continue;
    }

    const line = headLineById.get(base.id) ?? 1;

    if (current.group !== base.group) {
      problems.push({
        file,
        line,
        id: base.id,
        value: String(current.group),
        message:
          `Question "${base.id}" changed group from ${base.group} to ${current.group}. Restore group ${base.group} or apply the maintainer approval label in CI.`,
      });
    }

    if (current.question !== base.question) {
      problems.push({
        file,
        line,
        id: base.id,
        value: current.question,
        message: `Question "${base.id}" wording changed from ${JSON.stringify(base.question)} to ${
          JSON.stringify(current.question)
        }. Restore the frozen wording or apply the maintainer approval label in CI.`,
      });
    }

    if (current.api !== base.api) {
      problems.push({
        file,
        line,
        id: base.id,
        value: current.api,
        message:
          `Question "${base.id}" changed api from "${base.api}" to "${current.api}". Restore "${base.api}" or apply the maintainer approval label in CI.`,
      });
    }

    if (!stringsEqual(base.pages.old, current.pages.old)) {
      problems.push({
        file,
        line,
        id: base.id,
        value: JSON.stringify(current.pages.old),
        message: `Question "${base.id}" changed pages.old from ${
          JSON.stringify(base.pages.old)
        } to ${
          JSON.stringify(current.pages.old)
        }. Keep expected old pages frozen unless maintainer approval is granted.`,
      });
    }

    if (!stringsEqual(base.pages.new, current.pages.new)) {
      problems.push({
        file,
        line,
        id: base.id,
        value: JSON.stringify(current.pages.new),
        message: `Question "${base.id}" changed pages.new from ${
          JSON.stringify(base.pages.new)
        } to ${
          JSON.stringify(current.pages.new)
        }. Keep expected new pages frozen unless maintainer approval is granted.`,
      });
    }

    if (current.compile !== base.compile) {
      problems.push({
        file,
        line,
        id: base.id,
        value: String(current.compile),
        message:
          `Question "${base.id}" changed compile from ${base.compile} to ${current.compile}. Restore compile=${base.compile} or apply the maintainer approval label in CI.`,
      });
    }

    const factsChanged = !factsEqual(base.facts, current.facts);
    const removedChanged = !stringsEqual(base.removed, current.removed);
    if (factsChanged || removedChanged) {
      const pendingChangedTransition = base.api === 'changed' &&
        current.api === 'changed' &&
        base.facts.length === 0 &&
        base.removed.length === 0 &&
        hasRealFacts(current.facts) &&
        hasValidRemovedEntries(current.removed);
      if (!pendingChangedTransition) {
        if (factsChanged) {
          problems.push({
            file,
            line,
            id: base.id,
            value: JSON.stringify(current.facts),
            message: `Question "${base.id}" changed facts from ${JSON.stringify(base.facts)} to ${
              JSON.stringify(current.facts)
            }. Only empty changed-API facts may be populated without maintainer approval.`,
          });
        }
        if (removedChanged) {
          problems.push({
            file,
            line,
            id: base.id,
            value: JSON.stringify(current.removed),
            message: `Question "${base.id}" changed removed from ${
              JSON.stringify(base.removed)
            } to ${
              JSON.stringify(current.removed)
            }. Only empty changed-API removed lists may be populated without maintainer approval.`,
          });
        }
      }
    }
  }

  return problems;
}

const DEFAULT_REPO_ROOT = resolve(fromFileUrl(new URL('../../..', import.meta.url)));
const faults = 'packages/mcp/benchmarks/faults';
const QUESTIONS_REL_DIR = 'packages/mcp/benchmarks/questions';
const extra = QUESTIONS_REL_DIR + '/extra/';
const hard = QUESTIONS_REL_DIR + '/hard.json';

function protectedFile(path: string): boolean {
  return path.startsWith(faults + '/') || path.startsWith(extra) || path.endsWith('.json');
}

async function gitOutput(
  repoRoot: string,
  args: readonly string[],
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const out = await new Deno.Command('git', {
    args: [...args],
    cwd: repoRoot,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  return {
    ok: out.success,
    stdout: new TextDecoder().decode(out.stdout),
    stderr: new TextDecoder().decode(out.stderr),
  };
}

/** Each `source` is a path and a text of that file, with any white space: `path#text`. */
export async function sourceProblems(
  questions: readonly HardQuestion[],
  repoRoot: string,
): Promise<string[]> {
  const plain = (text: string) => text.replace(/\s+/g, ' ');
  const realRoot = await Deno.realPath(repoRoot);
  const problems: string[] = [];
  for (const { id, statements } of questions) {
    for (const { source } of statements) {
      const at = source.indexOf('#');
      const [path, text] = [source.slice(0, at), plain(source.slice(at + 1))];
      let content = '';
      if (at > 0 && text.trim() && !isAbsolute(path)) {
        const full = resolve(repoRoot, path);
        const rel = relative(repoRoot, full);
        if (rel && rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel)) {
          try {
            const stat = await Deno.lstat(full);
            const realFile = await Deno.realPath(full);
            const realRel = relative(realRoot, realFile);
            if (
              !stat.isSymlink &&
              realRel &&
              realRel !== '..' &&
              !realRel.startsWith('../') &&
              !isAbsolute(realRel)
            ) {
              content = await Deno.readTextFile(full);
            }
          } catch {
            content = '';
          }
        }
      }
      if (!plain(content).includes(text) || !content) {
        problems.push(`Question "${id}" has a source that is not in the repository: ${source}`);
      }
    }
  }
  return problems;
}

/** Run the full freeze check against a Git repository. Fails closed on any Git error. */
export async function runFreezeCheck(options: FreezeCheckOptions = {}): Promise<FreezeCheckResult> {
  const repoRoot = resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const baseRef = options.baseRef ?? 'origin/next';
  const approved = options.approved ?? false;

  const headRes = await gitOutput(repoRoot, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  if (!headRes.ok) {
    return {
      ok: false,
      compareCommit: null,
      checkedFiles: 0,
      problems: [],
      message: `FAIL: unable to resolve HEAD commit in ${repoRoot}: ${headRes.stderr.trim()}.`,
    };
  }
  const headSha = headRes.stdout.trim();

  const baseRes = await gitOutput(repoRoot, [
    'rev-parse',
    '--verify',
    '--quiet',
    `${baseRef}^{commit}`,
  ]);
  if (!baseRes.ok) {
    return {
      ok: false,
      compareCommit: null,
      checkedFiles: 0,
      problems: [],
      message:
        `FAIL: base Git ref "${baseRef}" was not found. Fetch it first (for example: git fetch origin ${baseRef}) or pass --base <commit>.`,
    };
  }
  const baseSha = baseRes.stdout.trim();

  let compareCommit: string;
  if (baseSha === headSha) {
    const dirtyRes = await gitOutput(repoRoot, [
      'status',
      '--porcelain',
      '--',
      QUESTIONS_REL_DIR,
      faults,
    ]);
    if (!dirtyRes.ok) {
      return {
        ok: false,
        compareCommit: null,
        checkedFiles: 0,
        problems: [],
        message: `FAIL: git status failed in ${repoRoot}: ${dirtyRes.stderr.trim()}.`,
      };
    }
    if (dirtyRes.stdout.trim().length > 0) {
      // Uncommitted edits on a branch whose HEAD equals baseRef: compare working tree against baseSha.
      compareCommit = baseSha;
    } else {
      // Clean checkout where baseRef === HEAD (e.g. post-merge push on next): compare against previous commit.
      const parentRes = await gitOutput(repoRoot, [
        'rev-parse',
        '--verify',
        '--quiet',
        'HEAD~1^{commit}',
      ]);
      if (!parentRes.ok) {
        return {
          ok: false,
          compareCommit: null,
          checkedFiles: 0,
          problems: [],
          message:
            `FAIL: base ref "${baseRef}" resolves to HEAD (${headSha}) and HEAD~1 is unavailable in this checkout. Fetch previous history (git fetch --depth=2) or pass --base <previous-sha>.`,
        };
      }
      compareCommit = parentRes.stdout.trim();
    }
  } else {
    const mbRes = await gitOutput(repoRoot, ['merge-base', baseSha, headSha]);
    if (!mbRes.ok) {
      return {
        ok: false,
        compareCommit: null,
        checkedFiles: 0,
        problems: [],
        message:
          `FAIL: unable to compute merge base between "${baseRef}" (${baseSha}) and HEAD (${headSha}). Deepen history so both commits share an ancestor.`,
      };
    }
    compareCommit = mbRes.stdout.trim();
  }

  const listed = await gitOutput(repoRoot, [
    'ls-tree',
    '-r',
    '--name-only',
    '-z',
    compareCommit,
    '--',
    QUESTIONS_REL_DIR,
    faults,
  ]);
  if (!listed.ok) {
    return {
      ok: false,
      compareCommit,
      checkedFiles: 0,
      problems: [],
      message: `FAIL: git ls-tree failed for ${compareCommit}: ${listed.stderr.trim()}.`,
    };
  }

  const baseFiles = listed.stdout.split('\0').filter(protectedFile).sort(compareCodePoints);
  if (baseFiles.length === 0) {
    return {
      ok: true,
      compareCommit,
      checkedFiles: 0,
      problems: [],
      message: `PASS: no frozen question files existed at ${
        compareCommit.slice(0, 12)
      } (initial introduction).`,
    };
  }

  const headFiles: string[] = [];
  const symlinkProblems: QuestionFreezeProblem[] = [];
  async function checkPathNoSymlink(relPath: string): Promise<boolean> {
    const parts = relPath.split('/');
    let current = repoRoot;
    let rel = '';
    for (const part of parts) {
      current = join(current, part);
      rel = rel ? `${rel}/${part}` : part;
      try {
        const info = await Deno.lstat(current);
        if (info.isSymlink) {
          symlinkProblems.push({
            file: rel,
            line: 1,
            id: rel,
            value: 'symlink',
            message:
              `${rel} is a symlink. Symbolic links are not allowed under protected benchmark trees.`,
          });
          return false;
        }
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) return true;
        throw error;
      }
    }
    return true;
  }
  async function walkQuestionFiles(dir: string, relPrefix: string): Promise<void> {
    try {
      for await (const entry of Deno.readDir(dir)) {
        const rel = `${relPrefix}/${entry.name}`;
        const full = join(dir, entry.name);
        if (entry.isSymlink) {
          symlinkProblems.push({
            file: rel,
            line: 1,
            id: rel,
            value: 'symlink',
            message:
              `${rel} is a symlink. Symbolic links are not allowed under protected benchmark trees.`,
          });
          continue;
        }
        if (entry.isDirectory) {
          await walkQuestionFiles(full, rel);
        } else if (entry.isFile && protectedFile(rel)) {
          headFiles.push(rel);
        }
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  if (await checkPathNoSymlink(QUESTIONS_REL_DIR)) {
    await walkQuestionFiles(join(repoRoot, QUESTIONS_REL_DIR), QUESTIONS_REL_DIR);
  }
  if (await checkPathNoSymlink(faults)) {
    await walkQuestionFiles(join(repoRoot, faults), faults);
  }
  headFiles.sort(compareCodePoints);

  if (symlinkProblems.length > 0) {
    return {
      ok: false,
      compareCommit,
      checkedFiles: headFiles.length + symlinkProblems.length,
      problems: symlinkProblems,
      message: `FAIL: ${symlinkProblems.length} symlink${
        symlinkProblems.length === 1 ? '' : 's'
      } found under protected benchmark trees.`,
    };
  }

  const baseFileSet = new Set(baseFiles);
  const headFileSet = new Set(headFiles);
  const allFiles = [...new Set([...baseFiles, ...headFiles])].sort(compareCodePoints);

  // The open set came after its empty file. It is added once, complete, with its faults.
  let introducesHard = false;
  if (headFileSet.has(hard)) {
    const before = baseFileSet.has(hard)
      ? (await gitOutput(repoRoot, ['show', `${compareCommit}:${hard}`])).stdout
      : '[]';
    const raw = await Deno.readTextFile(join(repoRoot, hard));
    introducesHard = before.trim() === '[]' && raw.trim() !== '[]' &&
      !baseFiles.some((file) => file.startsWith(faults + '/'));
    if (raw.trim() !== '[]') {
      const invalid: string[] = [];
      try {
        const value: unknown = JSON.parse(raw);
        const files = headFiles.filter((file) => file.startsWith(faults + '/'))
          .map((file) => file.slice(faults.length + 1));
        const folders = [...new Set(files.map((file) => file.split('/')[0]!))];
        invalid.push(...openHardSetProblems(value, folders));
        for (const folder of folders) {
          for (const name of ['trigger.sh', 'output.txt']) {
            if (!files.includes(`${folder}/${name}`)) {
              invalid.push(`The fault "${folder}" has no ${name}.`);
              continue;
            }
            const text = await Deno.readTextFile(join(repoRoot, faults, folder, name));
            if (text.trim().length === 0) {
              invalid.push(`The fault "${folder}" has an empty ${name}.`);
            }
          }
        }
        if (introducesHard && invalid.length === 0) {
          invalid.push(...await sourceProblems(value as HardQuestion[], repoRoot));
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        invalid.push(`The file is not valid JSON: ${error.message}.`);
      }
      if (invalid.length > 0) {
        return {
          ok: false,
          compareCommit,
          checkedFiles: allFiles.length,
          problems: invalid.map((message) => ({
            file: hard,
            line: 1,
            id: hard,
            value: 'invalid',
            message,
          })),
          message: `FAIL: ${hard} is not a valid set of hard questions.`,
        };
      }
    }
  }

  const problems: QuestionFreezeProblem[] = [];
  const seenGlobalIds = new Map<string, string>();

  for (const relFile of allFiles) {
    const inBase = baseFileSet.has(relFile);
    const inHead = headFileSet.has(relFile);

    if (relFile.startsWith(extra) || relFile === hard || relFile.startsWith(faults + '/')) {
      if (introducesHard && (relFile === hard || relFile.startsWith(faults + '/'))) continue;
      // Introduce the public checks once. All subsequent changes require approval.
      if (
        !baseFileSet.has(hard) && !baseFiles.some((f) => f.startsWith(extra)) &&
        (relFile === hard || relFile.startsWith(extra)) && !inBase
      ) continue;
      if (inBase && inHead) {
        const before = await gitOutput(repoRoot, ['rev-parse', compareCommit + ':' + relFile]);
        const after = await gitOutput(repoRoot, ['hash-object', '--', relFile]);
        if (
          before.ok && after.ok && before.stdout === after.stdout &&
          !(await Deno.lstat(join(repoRoot, relFile))).isSymlink
        ) continue;
      }
      const value = !inBase ? 'added' : !inHead ? 'deleted' : 'changed';
      problems.push({
        file: relFile,
        line: 1,
        id: relFile,
        value,
        message: relFile + ' was ' + value + '. Restore the file or request maintainer approval.',
      });
      continue;
    }
    if (!inBase && inHead) {
      problems.push({
        file: relFile,
        line: 1,
        id: relFile,
        value: relFile,
        message:
          `Question file "${relFile}" was added. Remove it or apply the maintainer approval label in CI.`,
      });
    }

    let baseQuestions: DocQuestion[] = [];
    if (inBase) {
      const baseShow = await gitOutput(repoRoot, ['show', `${compareCommit}:${relFile}`]);
      if (!baseShow.ok) {
        return {
          ok: false,
          compareCommit,
          checkedFiles: allFiles.length,
          problems: [],
          message:
            `FAIL: git show failed for ${compareCommit}:${relFile}: ${baseShow.stderr.trim()}.`,
        };
      }
      baseQuestions = JSON.parse(baseShow.stdout) as DocQuestion[];
    }

    if (inBase && !inHead) {
      problems.push({
        file: relFile,
        line: 1,
        id: relFile,
        value: relFile,
        message:
          `Question file "${relFile}" was deleted. Restore it or apply the maintainer approval label in CI.`,
      });
      continue;
    }

    let headRaw = '';
    let headQuestions: DocQuestion[] = [];
    try {
      headRaw = await Deno.readTextFile(join(repoRoot, relFile));
      const parsed = JSON.parse(headRaw);
      if (!Array.isArray(parsed)) {
        return {
          ok: false,
          compareCommit,
          checkedFiles: allFiles.length,
          problems: [],
          message: `FAIL: ${relFile}:1 expected a JSON array of questions.`,
        };
      }
      headQuestions = parsed as DocQuestion[];
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        compareCommit,
        checkedFiles: allFiles.length,
        problems: [],
        message: `FAIL: ${relFile}:1 could not parse question file: ${msg}. Fix the JSON syntax.`,
      };
    }

    const headLineById = findJsonIdLines(headRaw);
    for (const q of headQuestions) {
      const firstFile = seenGlobalIds.get(q.id);
      if (firstFile && firstFile !== relFile) {
        problems.push({
          file: relFile,
          line: headLineById.get(q.id) ?? 1,
          id: q.id,
          value: q.id,
          message:
            `Duplicate question id "${q.id}" also appears in "${firstFile}". Make every question id unique across files.`,
        });
      } else if (!firstFile) {
        seenGlobalIds.set(q.id, relFile);
      }
    }

    if (inBase) {
      problems.push(...compareFrozenQuestions(baseQuestions, headQuestions, relFile, headLineById));
    }
  }

  if (problems.length > 0 && !approved) {
    return {
      ok: false,
      compareCommit,
      checkedFiles: allFiles.length,
      problems,
      message: `FAIL: ${problems.length} frozen question change${
        problems.length === 1 ? '' : 's'
      } detected against ${compareCommit.slice(0, 12)} without maintainer label approval.`,
    };
  }

  const note = problems.length > 0 ? ` (${problems.length} approved edits allowed)` : '';
  return {
    ok: true,
    compareCommit,
    checkedFiles: allFiles.length,
    problems,
    message: `PASS: checked ${allFiles.length} frozen question files against ${
      compareCommit.slice(0, 12)
    }${note}.`,
  };
}

async function main(args: readonly string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      [
        'Check that open benchmark questions are not edited or deleted without maintainer label approval.',
        '',
        'Usage:',
        '  deno task docs:questions:check [--base <ref>] [--repo <dir>]',
        '',
        'Options:',
        '  --base <ref>   Git ref to resolve the merge base against (default: origin/next)',
        '  --repo <dir>   Repository root directory (default: current workspace)',
        '  --help, -h     Print this help',
        '',
        'Approval is derived from the trusted maintainer label in CI (GITHUB_ACTIONS=true and DOCS_QUESTIONS_APPROVED=1).',
      ].join('\n'),
    );
    return 0;
  }

  let baseRef = 'origin/next';
  let repoRoot = DEFAULT_REPO_ROOT;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '--base') {
      baseRef = args[++i] ?? '';
      if (!baseRef) {
        console.error('Missing Git ref after --base. Pass a branch name or commit hash.');
        return 2;
      }
    } else if (arg === '--repo') {
      repoRoot = args[++i] ?? '';
      if (!repoRoot) {
        console.error('Missing directory path after --repo. Pass a repository root path.');
        return 2;
      }
    } else {
      console.error(`Unknown option "${arg}". Run with --help to list valid options.`);
      return 2;
    }
  }

  const approved = Deno.env.get('GITHUB_ACTIONS') === 'true' &&
    Deno.env.get('DOCS_QUESTIONS_APPROVED') === '1';

  const result = await runFreezeCheck({ repoRoot, baseRef, approved });
  if (!result.ok) {
    for (const problem of result.problems) {
      console.error(`${problem.file}:${problem.line} ${problem.message}`);
    }
    console.error(result.message);
    return 1;
  }

  console.log(result.message);
  return 0;
}

if (import.meta.main) {
  Deno.exit(await main(Deno.args));
}

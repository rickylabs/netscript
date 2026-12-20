import { fromFileUrl, join } from '@std/path';
import { CodeChecker } from '../content/code/checker.ts';
import { createExampleProject } from '../content/code/example-project.ts';
import { type CodeCheck, prepareCode } from '../content/code/pass.ts';
import { pageKey } from '../content/links.ts';
import { parsePage } from '../content/page.ts';
import { type Problem, Problems } from '../content/problems.ts';
import { replaceTokens } from '../content/tokens.ts';
import { siteOptions } from './options.ts';

/** Folder of everything that a build writes for itself. */
export const GENERATED_DIR: string = fromFileUrl(new URL('../.generated', import.meta.url));

/** The compiler over the example project of the pages. */
export interface OpenCodeCheck extends CodeCheck, AsyncDisposable {
  /** Compile the files of the example project itself. */
  readonly checkProject: () => Promise<void>;
}

/** Create the example project, or take the one of the last build, and start its compiler. */
export async function openCodeCheck(repoRoot: string): Promise<OpenCodeCheck> {
  const project = await createExampleProject(repoRoot, GENERATED_DIR);
  const checker = new CodeChecker(project, join(GENERATED_DIR, 'types'));
  return {
    check: (snippets) => checker.check(snippets),
    checkProject: () => checker.checkProject(),
    projectRoot: project.root,
    exampleFiles: project.files,
    [Symbol.asyncDispose]: () => checker[Symbol.asyncDispose](),
  };
}

/**
 * Compile the code blocks of one page as a build does, and return the errors.
 *
 * `deno task docs:grade` calls this for rule R1, so both give the same result for a page.
 */
export async function checkPageCode(file: string): Promise<readonly Problem[]> {
  const { repoRoot, baseUrl, tokens } = await siteOptions();
  const problems = new Problems();
  const source = (await Deno.readTextFile(join(repoRoot, file))).replaceAll('\r\n', '\n');
  const key = pageKey(file.replace(/^docs\/content\//, ''));
  const page = parsePage(replaceTokens(source, tokens, file, problems), key, file, problems);
  if (page) {
    await using codeCheck = await openCodeCheck(repoRoot);
    await prepareCode([page], { repoRoot, baseUrl, version: tokens.version, codeCheck, problems });
  }
  return problems.all();
}

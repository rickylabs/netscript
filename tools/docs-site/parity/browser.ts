import { join, resolve } from 'node:path';

export interface Study {
  queries: { text: string; limit: number; path: string; urls: string[] }[];
  deferred: { url: string; bytes: number }[];
}
interface Suite {
  suites?: Suite[];
  specs: { title: string; tests: { projectName: string; status: string }[] }[];
}
export interface BrowserChecks {
  tests: string[];
  study: Study;
}

/** The public server sometimes refuses a file for a moment, so a check may run this many times. */
const TRIES = 3;

/** Check the public site in a browser. The checks before a merge have no second try. */
export async function browserChecks(url: string, dir: string): Promise<BrowserChecks> {
  const output = resolve(dir, 'playwright');
  const report = resolve(dir, 'search.json');
  const env = {
    DOCS_BROWSER_BASE_URL: url,
    DOCUMENTATION_BASE_URL: url,
    DOCS_BROWSER_OUTPUT_DIR: output,
    DOCS_SEARCH_REPORT: report,
  };
  async function run(args: string[]) {
    const proc = new Deno.Command('node', {
      cwd: 'tools/fresh-ui-browser',
      env,
      args,
      stdout: 'inherit',
      stderr: 'inherit',
    });
    if (!(await proc.output()).success) throw new Error('Browser check failed ' + args.join(' '));
  }
  for (let tries = 1;; tries++) {
    try {
      await run(['docs-tests/search.mjs']);
      break;
    } catch (error) {
      if (tries === TRIES) throw error;
      console.warn('Search check runs again', tries + 1, 'of', TRIES);
    }
  }
  const study: Study = JSON.parse(await Deno.readTextFile(report));
  if (study.queries.length !== 42 || !study.deferred.length) {
    throw new Error('Incomplete search report');
  }
  await run([
    'node_modules/@playwright/test/cli.js',
    'test',
    '--config',
    'docs.playwright.config.ts',
    '--workers=2',
    '--retries=' + (TRIES - 1),
    'landing.spec.ts',
    'documentation.spec.ts',
    'explorer.spec.ts',
    'code-blocks.spec.ts',
    'benchmarks.spec.ts',
    'parity.spec.ts',
  ]);
  const tests: string[] = [];
  function collect(suite: Suite) {
    for (const child of suite.suites ?? []) collect(child);
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        const name = test.projectName + ' ' + spec.title;
        if (test.status === 'flaky') console.warn('Passed after another try:', name);
        else if (test.status !== 'expected') {
          throw new Error('Missing or failed browser check ' + spec.title);
        }
        tests.push(name);
      }
    }
  }
  collect(JSON.parse(await Deno.readTextFile(join(output, 'results.json'))));
  for (const color of ['light', 'dark']) {
    for (const width of [390, 1440]) {
      const project = color + '-' + width;
      if (tests.filter((t) => t.startsWith(project + ' ')).length < 30) {
        throw new Error('Incomplete browser matrix ' + project);
      }
    }
  }
  return { tests, study };
}

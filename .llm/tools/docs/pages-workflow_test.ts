import { assert, assertEquals } from '@std/assert';
import { SNIPPET_CHECK_TIMEOUT_MS } from './snippet-process.ts';

interface SourceLine {
  number: number;
  indent: number;
  text: string;
}

interface WorkflowStep {
  name: string;
  run?: string;
  workingDirectory?: string;
  condition?: string;
  timeoutMinutes?: number;
}

interface PagesWorkflowContract {
  eventPaths: Record<'pull_request' | 'push', string[]>;
  buildSteps: WorkflowStep[];
  buildTimeoutMinutes: number;
  deployTimeoutMinutes: number;
  utilityBrowserTimeoutMinutes: number;
}

function sourceLines(source: string): SourceLine[] {
  return source.split('\n').flatMap((raw, index) => {
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) return [];
    const indent = raw.length - raw.trimStart().length;
    if (indent % 2 !== 0) throw new Error(`pages.yml:${index + 1}: odd indentation`);
    return [{ number: index + 1, indent, text: raw.trim() }];
  });
}

function sectionEnd(lines: SourceLine[], start: number): number {
  const parentIndent = lines[start].indent;
  const next = lines.findIndex((line, index) => index > start && line.indent <= parentIndent);
  return next < 0 ? lines.length : next;
}

function childIndex(
  lines: SourceLine[],
  start: number,
  end: number,
  indent: number,
  key: string,
): number {
  const matches = lines.flatMap((line, index) =>
    index > start && index < end && line.indent === indent && line.text === `${key}:` ? [index] : []
  );
  if (matches.length !== 1) {
    throw new Error(`pages.yml: expected one ${key} section at indent ${indent}`);
  }
  return matches[0];
}

function scalar(line: SourceLine, key: string): string | undefined {
  const prefix = `${key}:`;
  return line.text.startsWith(prefix) ? line.text.slice(prefix.length).trim() : undefined;
}

function parsePagesWorkflow(source: string): PagesWorkflowContract {
  const lines = sourceLines(source);
  const root = (key: string) => childIndex(lines, -1, lines.length, 0, key);
  const on = root('on');
  const onEnd = sectionEnd(lines, on);
  const eventPaths = {} as Record<'pull_request' | 'push', string[]>;

  for (const event of ['pull_request', 'push'] as const) {
    const eventStart = childIndex(lines, on, onEnd, 2, event);
    const eventEnd = sectionEnd(lines, eventStart);
    const pathsStart = childIndex(lines, eventStart, eventEnd, 4, 'paths');
    const pathsEnd = sectionEnd(lines, pathsStart);
    eventPaths[event] = lines.slice(pathsStart + 1, pathsEnd).map((line) => {
      if (line.indent !== 6 || !line.text.startsWith('- ')) {
        throw new Error(`pages.yml:${line.number}: malformed ${event}.paths entry`);
      }
      return line.text.slice(2);
    });
  }

  const jobs = root('jobs');
  const build = childIndex(lines, jobs, sectionEnd(lines, jobs), 2, 'build');
  const steps = childIndex(lines, build, sectionEnd(lines, build), 4, 'steps');
  const buildTimeoutMinutes = Number(
    lines.slice(build + 1, steps).filter((line) => line.indent === 4)
      .map((line) => scalar(line, 'timeout-minutes')).find((value) => value !== undefined),
  );
  const stepsEnd = sectionEnd(lines, steps);
  const stepStarts = lines.flatMap((line, index) =>
    index > steps && index < stepsEnd && line.indent === 6 && line.text.startsWith('- name:')
      ? [index]
      : []
  );
  const buildSteps = stepStarts.map((start, ordinal) => {
    const end = stepStarts[ordinal + 1] ?? stepsEnd;
    const name = lines[start].text.slice('- name:'.length).trim();
    const fields = lines.slice(start + 1, end).filter((line) => line.indent === 8);
    return {
      name,
      timeoutMinutes: Number(
        fields.map((line) => scalar(line, 'timeout-minutes')).find((value) => value !== undefined),
      ),
      run: fields.map((line) => scalar(line, 'run')).find((value) => value !== undefined),
      workingDirectory: fields.map((line) => scalar(line, 'working-directory')).find((value) =>
        value !== undefined
      ),
      condition: fields.map((line) => scalar(line, 'if')).find((value) => value !== undefined),
    };
  });

  const deploy = childIndex(lines, jobs, sectionEnd(lines, jobs), 2, 'deploy');
  const deployTimeoutMinutes = Number(
    lines.slice(deploy + 1, sectionEnd(lines, deploy)).filter((line) => line.indent === 4)
      .map((line) => scalar(line, 'timeout-minutes')).find((value) => value !== undefined),
  );
  const utilityBrowser = childIndex(lines, jobs, sectionEnd(lines, jobs), 2, 'utility-browser');
  const utilityBrowserTimeoutMinutes = Number(
    lines.slice(utilityBrowser + 1, sectionEnd(lines, utilityBrowser))
      .filter((line) => line.indent === 4)
      .map((line) => scalar(line, 'timeout-minutes')).find((value) => value !== undefined),
  );
  return {
    eventPaths,
    buildSteps,
    buildTimeoutMinutes,
    deployTimeoutMinutes,
    utilityBrowserTimeoutMinutes,
  };
}

Deno.test('Pages structurally revalidates docs for package and plugin changes before Lume', async () => {
  const workflow = parsePagesWorkflow(await Deno.readTextFile('.github/workflows/pages.yml'));
  const requiredPaths = [
    'apps/docs/**',
    'docs/content/**',
    'docs/site/**',
    'docs/design-system/**',
    'tools/docs-site/**',
    'tools/fresh-ui-browser/docs.playwright.config.ts',
    'tools/fresh-ui-browser/docs.deno.json',
    'tools/fresh-ui-browser/docs-tests/**',
    'tools/fresh-ui-browser/package.json',
    'tools/fresh-ui-browser/package-lock.json',
    'packages/**',
    "'!packages/**/tests/**'",
    "'!packages/cli/e2e/**'",
    "'!packages/**/*_test.ts'",
    "'!packages/**/*.test.ts'",
    'plugins/**',
    "'!plugins/**/tests/**'",
    "'!plugins/**/*_test.ts'",
    "'!plugins/**/*.test.ts'",
    '.llm/tools/docs/**',
    'deno.json',
    'deno.lock',
    '.github/scripts/ci-classify-changes.ts',
    '.github/scripts/ci-classify-changes.test.ts',
    '.github/workflows/pages.yml',
  ];
  assertEquals(workflow.eventPaths.pull_request, requiredPaths);
  assertEquals(workflow.eventPaths.push, requiredPaths);

  const snippetIndex = workflow.buildSteps.findIndex((step) =>
    step.run === 'deno task docs:snippets'
  );
  const lumeIndex = workflow.buildSteps.findIndex((step) => step.run === 'deno task build');
  assert(snippetIndex >= 0, 'Pages build job must invoke deno task docs:snippets');
  assert(lumeIndex >= 0, 'Pages build job must invoke the Lume build');
  assert(snippetIndex < lumeIndex, 'docs:snippets must run before the Lume build');
  assertEquals(
    workflow.buildSteps[snippetIndex].workingDirectory,
    undefined,
    'docs:snippets must run from the repository root',
  );
  assertEquals(workflow.buildSteps[lumeIndex].workingDirectory, 'docs/site');
  const snippetTimeout = workflow.buildSteps[snippetIndex].timeoutMinutes;
  assert(Number.isSafeInteger(snippetTimeout), 'snippet step needs a finite timeout');
  assert(
    snippetTimeout! * 60_000 > SNIPPET_CHECK_TIMEOUT_MS,
    'allow worker cleanup before step timeout',
  );
  assert(Number.isSafeInteger(workflow.buildTimeoutMinutes), 'build job needs a finite timeout');
  assert(
    workflow.buildTimeoutMinutes > snippetTimeout!,
    'allow the remaining build steps to finish',
  );
});

Deno.test('Pages deploys on pushes to both main and next so the next channel stays current', async () => {
  const source = await Deno.readTextFile('.github/workflows/pages.yml');
  assert(source.includes('  pull_request:\n    branches: [main, next]'));
  assert(source.includes('  push:\n    branches: [main, next]'));
});

Deno.test('a publication starts the docs build after its packages are on JSR', async () => {
  const pages = await Deno.readTextFile('.github/workflows/pages.yml');
  assertEquals(
    /^ {2}release:/m.test(pages),
    false,
    'a release event starts before the publication',
  );
  assert(/^ {2}workflow_dispatch:/m.test(pages));
  for (
    const [workflow, publishJob] of [
      ['publish.yml', 'publish'],
      ['release-canary.yml', 'publish-canary'],
      ['release-preview-publish.yml', 'publish-preview'],
    ]
  ) {
    const source = await Deno.readTextFile(`.github/workflows/${workflow}`);
    const job = /^ {2}start-docs-build:\n((?: {4}.*\n)+)/m.exec(source)?.[1] ?? '';
    assert(job.includes(`    needs: ${publishJob}\n`), workflow);
    assert(!/^ {4}if:/m.test(job), `${workflow}: an if can start a build without a publication`);
    assert(job.includes('      actions: write\n'), workflow);
    assert(/actions\/workflows\/pages\.yml\/dispatches" \\\n +-f ref=main\n/.test(job), workflow);
  }
});

Deno.test('a deployment and a daily run compare the live pages with JSR', async () => {
  const pages = await Deno.readTextFile('.github/workflows/pages.yml');
  const job = /^ {2}live-versions:\n((?: {4}.*\n)+)/m.exec(pages)?.[1] ?? '';
  assert(job.includes('    needs: deploy\n'));
  assert(!/^ {4}if:/m.test(job), 'an if can compare pages that were not deployed');
  assert(job.includes('tools/docs-site/check-live-versions.ts'));
  const daily = await Deno.readTextFile('.github/workflows/docs-live-versions.yml');
  assert(/^ {4}- cron: '\d+ \d+ \* \* \*'$/m.test(daily));
  assert(daily.includes('tools/docs-site/check-live-versions.ts'));
});

Deno.test('a pull request verifies the Fresh next documentation app', async () => {
  const workflow = parsePagesWorkflow(await Deno.readTextFile('.github/workflows/pages.yml'));
  const step = workflow.buildSteps.find((step) => step.workingDirectory === 'apps/docs');
  assertEquals(step?.run, 'deno task verify');
  assert(step?.condition?.includes("github.event_name == 'pull_request'"));
  assert(step?.condition?.includes("hashFiles('apps/docs/deno.json') != ''"));
});

Deno.test('Pages deploy releases the serial queue within its own finite deadline', async () => {
  const workflow = parsePagesWorkflow(await Deno.readTextFile('.github/workflows/pages.yml'));
  assert(
    Number.isSafeInteger(workflow.deployTimeoutMinutes) && workflow.deployTimeoutMinutes > 0,
    'deploy job needs a finite positive timeout',
  );
  assertEquals(
    workflow.deployTimeoutMinutes,
    10,
    'ten minutes matches the deploy-pages default and covers a slow Pages backend; normal jobs take 9–10 seconds',
  );
  assert(
    Number.isSafeInteger(workflow.utilityBrowserTimeoutMinutes) &&
      workflow.utilityBrowserTimeoutMinutes >= 30,
    'utility-browser runs reproducibility, apps/docs build, and the serial Playwright specs of one color scheme (about 13 min) and needs at least 30 minutes',
  );
});

Deno.test('the browser jobs of Pages cover every color scheme of the docs tests', async () => {
  const pages = await Deno.readTextFile('.github/workflows/pages.yml');
  const config = await Deno.readTextFile('tools/fresh-ui-browser/docs.playwright.config.ts');
  const jobs = /^ +scheme: \[(.+)\]$/m.exec(pages)![1].split(', ');
  const schemes = /projects: \(\[(.+)\] as const\)/.exec(config)![1].replaceAll("'", '').split(
    ', ',
  );
  assertEquals(jobs, schemes);
  assert(pages.includes("--project '${{ matrix.scheme }}-*'"));
});

Deno.test('the private checks read the pages of a pull request and execute nothing from them', async () => {
  const pages = await Deno.readTextFile('.github/workflows/pages.yml');
  const checks = await Deno.readTextFile('.github/workflows/docs-checks.yml');
  const name = /^name: (.+)$/m.exec(pages)![1];
  assert(checks.includes(`    workflows: [${name}]\n`), 'the name of the docs build changed');
  assertEquals(pages.split('name: docs-built-pages\n').length, 2);
  // `workflow_run` and the environment read this file from the default branch only.
  assert(!/^ {2}(?:pull_request|pull_request_target|push):/m.test(checks));
  for (const job of checks.split(/^ {2}(?=[\w-]+:\n {4}name:)/m).slice(1)) {
    assertEquals(job.includes('secrets.'), job.includes('    environment: docs-checks\n'), job);
    // Manual dispatch must stay pinned to the default branch and never check out a PR ref.
    if (job.includes("github.event_name == 'workflow_dispatch'")) {
      assert(job.includes("github.ref == 'refs/heads/main'"), job);
      assert(job.includes('          ref: main\n'), job);
    }
    for (const [, ref] of job.matchAll(/^ +ref:\s*(\S+)/gm)) {
      assertEquals(ref, 'main', job);
    }
    assert(!/^ +working-directory:/m.test(job), job);
    assert(job.includes('persist-credentials: false'), job);
    assert(!/run: .*docs-built-pages\/(?!\S*")/.test(job), job);
  }
  for (const [, uses] of checks.matchAll(/^\s*uses:\s*(\S+)/gm)) {
    assert(/@[0-9a-f]{40}$/.test(uses), `action must be pinned to a commit SHA: ${uses}`);
  }
  for (const word of ['ANTHROPIC', 'OPENAI', 'CODEX', '--yes']) {
    assert(!checks.includes(word), `${word}: this workflow calls no paid model`);
  }
});

Deno.test('Pages requires parity reports and verifies next after deployment without gating the publisher', async () => {
  const pages = await Deno.readTextFile('.github/workflows/pages.yml');
  const job = (name: string) =>
    new RegExp('^  ' + name + ':\\n((?:    .*\\n)+)', 'm').exec(pages)?.[1] ?? '';
  const parity = job('parity');
  assert(parity.includes("github.event_name == 'pull_request'"));
  assert(parity.includes('run: deno task docs:parity\n'));
  for (const ext of ['json', 'md']) {
    assert(parity.includes('test -s .llm/tmp/docs-parity/parity-report.' + ext));
  }
  assert(parity.includes('if-no-files-found: error'));
  assert(!job('deploy').includes('parity'));
  assert(!job('build').includes('--require-preview'));
  assert(job('live-next').includes('needs: [deploy, parity]'));
  assert(job('live-next').includes('run: deno task docs:parity:live'));
  assert(
    job('deploy').includes('group: pages-deploy'),
    'deploy must hold the repo-wide pages-deploy concurrency mutex',
  );
  assert(
    job('deploy').includes('tools/docs-site/assemble-channels.ts'),
    'deploy must assemble channels inside the pages-deploy mutex to avoid stale channel snapshots',
  );
  assert(
    job('deploy').includes('artifact_name: github-pages-${{ github.run_attempt }}'),
    'deploy must version artifact names per attempt so failed deploys can be re-run cleanly',
  );
  assert(
    pages.includes("cancel-in-progress: ${{ github.event_name == 'pull_request' }}"),
    'PR runs cancel superseded builds while running next/main deployments finish without starvation (#3300)',
  );
  assert(
    pages.includes("format('main-{0}', github.run_id)"),
    'main runs must use per-run workflow build groups so pending main runs are never evicted',
  );
  assert(
    pages.includes('&event=push&status=success&per_page=1'),
    'push diff resolution must filter to push runs so PR branches cannot spoof last_green',
  );
  assert(
    pages.includes('git log --first-parent --diff-merges=first-parent --name-status -M'),
    'push diff must inspect per-commit history so reverts since last_green still deploy',
  );
});

import { assert, assertEquals, assertRejects } from '@std/assert';
import { fromFileUrl, join, resolve } from 'jsr:@std/path@^1';
import {
  BASELINE_COMMIT,
  computeSourceGroupSha256,
  computeSourcesSha256,
  extractSecondLevelAnchors,
  groupForSource,
  isBaselinePageSource,
  isValidCoverageTarget,
  type KnownTargets,
  readBaselineInventory,
  readKnownTargets,
  slugifyBaselineHeading,
  validateCoverageRows,
  verifyRenderedAnchors,
} from './coverage.ts';

const REPO_ROOT = resolve(fromFileUrl(new URL('../../..', import.meta.url)));

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const out = await new Deno.Command('git', {
    args: [...args],
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (!out.success) {
    throw new Error(`git ${args.join(' ')} failed: ${new TextDecoder().decode(out.stderr)}`);
  }
  return new TextDecoder().decode(out.stdout).trim();
}

Deno.test('isBaselinePageSource skips underscore folders and files', () => {
  assertEquals(isBaselinePageSource('index.vto'), true);
  assertEquals(isBaselinePageSource('guides/jobs.md'), true);
  assertEquals(isBaselinePageSource('comparisons/benchmarks.page.ts'), true);
  assertEquals(isBaselinePageSource('_plan/16-docs-engine-plan.md'), false);
  assertEquals(isBaselinePageSource('guides/_draft.md'), false);
  assertEquals(isBaselinePageSource('assets/logo.svg'), false);
});

Deno.test('extractSecondLevelAnchors uses one collision set across h1-h4, handles explicit IDs, and skips fences', () => {
  const md = [
    '# A',
    '## A',
    '### A-1',
    '## A-1',
    '```md',
    '## Inside fence',
    '```',
    '~~~markdown',
    '## Inside tilde fence',
    '~~~',
    '## `@netscript/config/merge` {#sub-path-config-merge}',
    '## Worker runtime modes (`WORKER_RUNTIMES`)',
  ].join('\n');
  // `# A` takes `a`; first `## A` takes `a-1`; `### A-1` collides with `a-1` and takes `a-1-1`;
  // `## A-1` collides with `a-1` and `a-1-1` so it takes `a-1-2`. Zero duplicate IDs!
  assertEquals(extractSecondLevelAnchors(md), [
    'a-1',
    'a-1-2',
    'sub-path-config-merge',
    'worker-runtime-modes-worker_runtimes',
  ]);
  assertEquals(
    slugifyBaselineHeading('1. Narrow declared errors, then inspect HTTP status'),
    '1-narrow-declared-errors-then-inspect-http-status',
  );
});

Deno.test('readBaselineInventory counts files and headings from a self-contained Git repo and names fetch command when missing', async () => {
  const repo = await Deno.makeTempDir({ prefix: 'netscript-cov-git-' });
  try {
    await git(repo, ['init', '-b', 'next']);
    await git(repo, ['config', 'user.email', 'test@example.com']);
    await git(repo, ['config', 'user.name', 'Test User']);

    await Deno.mkdir(join(repo, 'docs/site/_includes'), { recursive: true });
    await Deno.mkdir(join(repo, 'docs/site/guides'), { recursive: true });
    await Deno.writeTextFile(join(repo, 'docs/site/index.vto'), '<h1>Home</h1>\n');
    await Deno.writeTextFile(join(repo, 'docs/site/data.page.ts'), 'export default {};\n');
    await Deno.writeTextFile(join(repo, 'docs/site/_includes/nav.vto'), '<nav />\n');
    await Deno.writeTextFile(
      join(repo, 'docs/site/guides/one.md'),
      '# Title\n\n## Alpha\n\n## Beta {#custom-beta}\n\n```md\n## Ignored\n```\n',
    );
    await git(repo, ['add', '.']);
    await git(repo, ['commit', '-m', 'baseline']);
    const sha = await git(repo, ['rev-parse', 'HEAD']);

    const inv = await readBaselineInventory(repo, sha);
    assertEquals(inv.files.length, 3);
    assertEquals(inv.markdown, 1);
    assertEquals(inv.vento, 1);
    assertEquals(inv.pageTs, 1);
    assertEquals(inv.headings, 2);
    assertEquals(inv.sources, [
      'data.page.ts',
      'guides/one.md',
      'guides/one.md#alpha',
      'guides/one.md#custom-beta',
      'index.vto',
    ]);

    // Missing commit MUST report the exact git fetch command.
    await assertRejects(
      () => readBaselineInventory(repo, BASELINE_COMMIT),
      Error,
      `git fetch --depth=1 origin ${BASELINE_COMMIT}`,
    );
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test('validateCoverageRows catches group reassignment via checksum, unknown targets, and unmapped group rows', async () => {
  const baselineSources = ['index.vto', 'guide.md', 'guide.md#intro', 'old.md'];
  const knownTargets: KnownTargets = {
    pages: new Set(['/', '/guides/jobs/run-a-job/']),
    starters: new Set(['shop']),
    components: new Set(['button']),
    modules: new Map([['plugin-workers-core', new Set()], ['sdk', new Set(['client'])]]),
    cliCommands: new Set(['init']),
  };

  const validRows = [
    { source: 'index.vto', group: 0, to: 'page', target: '/' },
    { source: 'guide.md', group: 0, to: 'page', target: '/guides/jobs/run-a-job/' },
    {
      source: 'guide.md#intro',
      group: 0,
      to: 'reference',
      target: '/reference/plugin-workers-core/',
    },
    { source: 'old.md', group: 7, to: 'dropped', reason: 'Removed in the release.' },
  ];
  const manifest = {
    commit: BASELINE_COMMIT,
    files: 3,
    markdown: 2,
    vento: 1,
    pageTs: 0,
    headings: 1,
    rows: 4,
    sourcesSha256: await computeSourcesSha256(baselineSources),
    sourceGroupSha256: await computeSourceGroupSha256(validRows),
  };

  const ok = await validateCoverageRows({
    rows: validRows,
    rawJson: JSON.stringify(validRows, null, 2),
    file: 'coverage.json',
    knownTargets,
    baselineManifest: manifest,
    group: 0,
  });
  assertEquals(ok.ok, true, JSON.stringify(ok.problems));

  // Moving a row from group 7 to group 8 MUST fail the (source, group) ownership checksum!
  const reassignedRows = validRows.map((r) => r.source === 'old.md' ? { ...r, group: 8 } : r);
  const reassigned = await validateCoverageRows({
    rows: reassignedRows,
    rawJson: JSON.stringify(reassignedRows, null, 2),
    file: 'coverage.json',
    knownTargets,
    baselineManifest: manifest,
    group: 7,
  });
  assertEquals(reassigned.ok, false);
  assert(reassigned.problems.some((p) => p.message.includes('ownership digest')));

  // Missing row, extra row, unknown target, missing reason, unmapped group-0 row all fail.
  const brokenRows = [
    { source: 'index.vto', group: 0, to: 'page', target: '/no-such-page/' },
    { source: 'guide.md', group: 0 },
    { source: 'old.md', group: 1, to: 'dropped' },
    { source: 'extra.md', group: 2 },
  ];
  const fail = await validateCoverageRows({
    rows: brokenRows,
    rawJson: JSON.stringify(brokenRows, null, 2),
    file: 'coverage.json',
    knownTargets,
    baselineSources,
    group: 0,
  });
  assertEquals(fail.ok, false);
  const messages = fail.problems.map((p) => p.message).join('\n');
  assert(messages.includes('unknown target "/no-such-page/"'));
  assert(messages.includes('group 0 row "guide.md" has no "to" mapping'));
  assert(messages.includes('dropped row "old.md" has reason undefined'));
  assert(messages.includes('source "extra.md" is not in docs/site/'));
  assert(messages.includes('baseline source "guide.md#intro" is missing'));
});

Deno.test('isValidCoverageTarget rejects ghost starters, ghost components, and ghost subpaths', async () => {
  const known = await readKnownTargets(REPO_ROOT);

  // Valid targets pass.
  assertEquals(isValidCoverageTarget('/guides/ui/change-the-theme/', 'page', known), true);
  assertEquals(isValidCoverageTarget('/starters/shop/', 'page', known), true);
  assertEquals(isValidCoverageTarget('/design-system/components/button/', 'page', known), true);
  assertEquals(isValidCoverageTarget('/reference/sdk/', 'reference', known), true);
  assertEquals(isValidCoverageTarget('/reference/sdk/client/', 'reference', known), true);
  assertEquals(isValidCoverageTarget('@netscript/sdk/client', 'reference', known), true);
  assertEquals(isValidCoverageTarget('/reference/cli/init/', 'reference', known), true);
  assertEquals(isValidCoverageTarget('/reference/cli/service/', 'reference', known), true);
  assertEquals(isValidCoverageTarget('/reference/cli/contract/', 'reference', known), true);
  assertEquals(isValidCoverageTarget('/reference/cli/compile/', 'reference', known), true);
  assertEquals(isValidCoverageTarget('/reference/cli/ui:add/', 'reference', known), true);

  // Ghost targets and non-command feature folder names MUST fail.
  assertEquals(isValidCoverageTarget('/reference/cli/services/', 'reference', known), false);
  assertEquals(isValidCoverageTarget('/reference/cli/contracts/', 'reference', known), false);
  assertEquals(isValidCoverageTarget('/reference/cli/root/', 'reference', known), false);
  assertEquals(isValidCoverageTarget('/reference/cli/plugins/', 'reference', known), false);
  assertEquals(isValidCoverageTarget('/starters/ghost/', 'page', known), false);
  assertEquals(isValidCoverageTarget('/design-system/components/ghost/', 'page', known), false);
  assertEquals(isValidCoverageTarget('/reference/sdk/ghost/', 'reference', known), false);
  assertEquals(isValidCoverageTarget('@netscript/sdk/ghost', 'reference', known), false);
  assertEquals(isValidCoverageTarget('/reference/nonexistent-pkg/', 'reference', known), false);
  assertEquals(isValidCoverageTarget('/not-a-planned-page/', 'page', known), false);
  assertEquals(groupForSource('web-layer/how-to/theme-your-app.md#pick-a-preset'), 0);
});

Deno.test('verifyRenderedAnchors checks literal IDs and one-to-many renderedAnchors aliases', async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(dir, 'how-to'), { recursive: true });
    await Deno.writeTextFile(
      join(dir, 'how-to/index.html'),
      '<h2 id="web-layer">Web</h2><h2 id="ai">AI</h2>',
    );
    const rows = [
      { source: 'how-to/index.md#web-layer', group: 4 },
      {
        source: 'how-to/index.md#-template-',
        group: 4,
        renderedAnchors: ['web-layer', 'ai'],
      },
    ];
    assertEquals(
      await verifyRenderedAnchors(rows, dir, 'coverage.json', JSON.stringify(rows, null, 2)),
      [],
    );

    const badRows = [{ source: 'how-to/index.md#missing-id', group: 4 }];
    const problems = await verifyRenderedAnchors(
      badRows,
      dir,
      'coverage.json',
      JSON.stringify(badRows, null, 2),
    );
    assertEquals(problems.length, 1);
    assert(problems[0]!.message.includes('#missing-id'));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('docs:coverage --init refuses to overwrite an existing destination without --force', async () => {
  const dir = await Deno.makeTempDir();
  const target = join(dir, 'coverage.json');
  try {
    await Deno.writeTextFile(target, '[{"source":"keep-me","group":0}]\n');
    const script = new URL('./coverage.ts', import.meta.url).pathname;
    const proc = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        '--allow-write',
        '--allow-run=git',
        script,
        '--init',
        '--out',
        target,
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(proc.code, 1);
    const stderr = new TextDecoder().decode(proc.stderr);
    assert(stderr.includes('--force'), stderr);
    // Original file content must remain intact!
    assert((await Deno.readTextFile(target)).includes('keep-me'));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

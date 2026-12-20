import { assert, assertMatch, assertStringIncludes } from '@std/assert';

const readyWorkflows = [
  'charts-quality.yml',
  'ci.yml',
  'code-quality.yml',
  'e2e-cli.yml',
  'figma-component-library.yml',
  'fresh-ui-quality.yml',
  'pr-metadata-gates.yml',
  'surface-diff.yml',
];

Deno.test('workflows with explicit PR activity filters handle ready_for_review', async () => {
  for (const name of readyWorkflows) {
    const source = await Deno.readTextFile(`.github/workflows/${name}`);
    assertStringIncludes(source, 'ready_for_review', name);
  }
});

Deno.test('next receives the same PR checks as main without enabling push or deployment', async () => {
  for (const name of ['ci.yml', 'pr-metadata-gates.yml']) {
    const source = await Deno.readTextFile(`.github/workflows/${name}`);
    assertStringIncludes(
      source,
      "  pull_request:\n    branches: [main, next, 'feat/**', 'epic/**', 'canary/**']",
      name,
    );
  }
  for (const name of ['fresh-ui-quality.yml', 'pages.yml']) {
    const source = await Deno.readTextFile(`.github/workflows/${name}`);
    assertStringIncludes(source, '  pull_request:\n    branches: [main, next]', name);
    assertMatch(source, / {2}pull_request:\n(?: {4}.+\n)*? {4}paths:\n/, name);
  }
  assertStringIncludes(
    await Deno.readTextFile('.github/workflows/fresh-ui-quality.yml'),
    '  push:\n    branches: [main]',
    'fresh-ui-quality.yml',
  );
  // pages.yml also deploys the `/next/` channel on push to `next`, so docs merges there refresh Pages.
  assertStringIncludes(
    await Deno.readTextFile('.github/workflows/pages.yml'),
    '  push:\n    branches: [main, next]',
    'pages.yml',
  );
  // The remaining PR workflows admit all bases. A main-only filter would silently
  // remove those checks from next, even if the four filters above still pass.
  for (
    const name of [
      'charts-quality.yml',
      'code-quality.yml',
      'command-postgres.yml',
      'e2e-cli.yml',
      'figma-component-library.yml',
      'surface-diff.yml',
    ]
  ) {
    const source = await Deno.readTextFile(`.github/workflows/${name}`);
    const pr = source.match(/^ {2}pull_request:\n((?: {4}.*\n)+)/m)?.[1];
    assert(pr && !/^ {4}branches(?:-ignore)?:/m.test(pr), name);
  }
  const core = await Deno.readTextFile('.github/workflows/ci.yml');
  assertStringIncludes(
    core,
    "  push:\n    branches: [main, 'feat/package-quality']\n    tags: ['v*']",
  );
  const metadata = await Deno.readTextFile('.github/workflows/pr-metadata-gates.yml');
  assert(!/^ {2}push:/m.test(metadata));
  assertStringIncludes(metadata, 'ready_for_review, edited, labeled, unlabeled');
  assertStringIncludes(metadata, 'if: github.event.pull_request.draft == false');
  const pages = await Deno.readTextFile('.github/workflows/pages.yml');
  assertStringIncludes(pages, "  deploy:\n    if: github.event_name != 'pull_request'");
});

Deno.test('draft PRs schedule no core, e2e, quality, or surface jobs', async () => {
  const core = await Deno.readTextFile('.github/workflows/ci.yml');
  for (
    const job of [
      'close-gate',
      'classify',
      'check-test-shard',
      'check-test',
      'quality',
      'deps-report',
    ]
  ) {
    const block = core.match(
      new RegExp(`^  ${job}:\\n([\\s\\S]*?)(?=^  [a-z][a-z0-9-]*:|\\z)`, 'm'),
    )?.[1];
    assert(block, `missing core job ${job}`);
    assertStringIncludes(block, 'github.event.pull_request.draft == false', job);
  }

  const e2e = await Deno.readTextFile('.github/workflows/e2e-cli.yml');
  assertMatch(e2e, /classify:[\s\S]*?github\.event\.pull_request\.draft == false/);

  const quality = await Deno.readTextFile('.github/workflows/code-quality.yml');
  assertMatch(quality, /code-quality:[\s\S]*?github\.event\.pull_request\.draft == false/);

  const freshUi = await Deno.readTextFile('.github/workflows/fresh-ui-quality.yml');
  assertMatch(freshUi, /classify:[\s\S]*?github\.event\.pull_request\.draft == false/);

  const charts = await Deno.readTextFile('.github/workflows/charts-quality.yml');
  assertMatch(charts, /charts-browser:[\s\S]*?github\.event\.pull_request\.draft == false/);

  const surface = await Deno.readTextFile('.github/workflows/surface-diff.yml');
  assertMatch(surface, /classify:[\s\S]*?github\.event\.pull_request\.draft == false/);
  assertMatch(surface, /surface-diff:[\s\S]*?needs\.classify\.result != 'skipped'/);
});

Deno.test('capability-vector and label overrides remain composed beneath draft gating', async () => {
  const e2e = await Deno.readTextFile('.github/workflows/e2e-cli.yml');
  for (
    const token of [
      'run_static',
      'run_runtime',
      'needs_desktop',
      'ci:skip-scaffold',
      'ci:skip-e2e',
      'ci:full',
    ]
  ) {
    assertStringIncludes(e2e, token);
  }
});

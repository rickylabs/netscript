import { assert, assertMatch, assertStringIncludes } from '@std/assert';

const readyWorkflows = [
  'ci.yml',
  'code-quality.yml',
  'e2e-cli.yml',
  'fresh-ui-quality.yml',
  'pr-metadata-gates.yml',
  'surface-diff.yml',
];

Deno.test('every pull-request workflow handles ready_for_review', async () => {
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
    assertStringIncludes(source, '  push:\n    branches: [main]', name);
  }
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

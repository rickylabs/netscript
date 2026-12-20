import { assert, assertEquals } from '@std/assert';
import {
  BASELINE_COMMIT,
  BASELINE_COUNTS,
  buildInitialCoverageRows,
  extractSecondLevelAnchors,
  groupForSource,
  isBaselinePageSource,
  isValidCoverageTarget,
  PLANNED_PAGE_ADDRESSES,
  readBaselineInventory,
  readKnownPageAddresses,
  readWorkspaceModules,
  slugifyBaselineHeading,
  validateCoverageRows,
} from './coverage.ts';
import { fromFileUrl, resolve } from 'jsr:@std/path@^1';

const REPO_ROOT = resolve(fromFileUrl(new URL('../../..', import.meta.url)));

Deno.test('isBaselinePageSource skips underscore folders and files', () => {
  assertEquals(isBaselinePageSource('index.vto'), true);
  assertEquals(isBaselinePageSource('guides/jobs.md'), true);
  assertEquals(isBaselinePageSource('comparisons/benchmarks.page.ts'), true);
  assertEquals(isBaselinePageSource('_plan/16-docs-engine-plan.md'), false);
  assertEquals(isBaselinePageSource('guides/_draft.md'), false);
  assertEquals(isBaselinePageSource('assets/logo.svg'), false);
});

Deno.test('extractSecondLevelAnchors skips fenced code blocks and deduplicates headings', () => {
  const md = [
    '# Title',
    '## Pick a preset',
    '```md',
    '## Inside fence',
    '```',
    '~~~markdown',
    '## Inside tilde fence',
    '~~~',
    '### Third level',
    '## Pick a preset',
    '## Worker runtime modes (`WORKER_RUNTIMES`)',
  ].join('\n');
  assertEquals(extractSecondLevelAnchors(md), [
    'pick-a-preset',
    'pick-a-preset-1',
    'worker-runtime-modes-worker_runtimes',
  ]);
  assertEquals(
    slugifyBaselineHeading('1. Narrow declared errors, then inspect HTTP status'),
    '1-narrow-declared-errors-then-inspect-http-status',
  );
});

Deno.test('baseline commit yields the exact planned counts (243 files, 1555 headings, 1798 rows)', async () => {
  const inventory = await readBaselineInventory(REPO_ROOT, BASELINE_COMMIT);
  assertEquals(inventory.files.length, BASELINE_COUNTS.files);
  assertEquals(inventory.markdown, BASELINE_COUNTS.markdown);
  assertEquals(inventory.vento, BASELINE_COUNTS.vento);
  assertEquals(inventory.pageTs, BASELINE_COUNTS.pageTs);
  assertEquals(inventory.headings, BASELINE_COUNTS.headings);
  assertEquals(inventory.sources.length, BASELINE_COUNTS.rows);

  const rows = buildInitialCoverageRows(inventory.sources, true);
  assertEquals(rows.length, BASELINE_COUNTS.rows);
  for (const row of rows) {
    assert(row.group >= 0 && row.group <= 13, `group out of range for ${row.source}: ${row.group}`);
    if (row.group !== 0) {
      assertEquals(row.to, undefined, `non-group-0 row ${row.source} must stay unmapped`);
    } else {
      assert(row.to !== undefined, `group-0 row ${row.source} must be mapped`);
    }
  }
});

Deno.test('validateCoverageRows catches missing, extra, unknown target, missing reason and unmapped group rows', () => {
  const baselineSources = ['index.vto', 'guide.md', 'guide.md#intro', 'old.md'];
  const knownPages = new Set(PLANNED_PAGE_ADDRESSES);
  const knownModules = new Set(['sdk', 'plugin-workers-core', 'cli']);

  const validRows = [
    { source: 'index.vto', group: 0, to: 'page', target: '/' },
    { source: 'guide.md', group: 0, to: 'page', target: '/guides/jobs/run-a-job/' },
    {
      source: 'guide.md#intro',
      group: 0,
      to: 'reference',
      target: '/reference/plugin-workers-core/',
    },
    { source: 'old.md', group: 1, to: 'dropped', reason: 'Removed in the release.' },
  ];
  const validJson = JSON.stringify(validRows, null, 2);
  const ok = validateCoverageRows({
    rows: validRows,
    rawJson: validJson,
    file: 'coverage.json',
    baselineSources,
    knownPages,
    knownModules,
    group: 0,
  });
  assertEquals(ok.ok, true);
  assertEquals(ok.problems, []);

  const brokenRows = [
    { source: 'index.vto', group: 0, to: 'page', target: '/no-such-page/' },
    { source: 'guide.md', group: 0 },
    { source: 'old.md', group: 1, to: 'dropped' },
    { source: 'extra.md', group: 2 },
  ];
  const brokenJson = JSON.stringify(brokenRows, null, 2);
  const fail = validateCoverageRows({
    rows: brokenRows,
    rawJson: brokenJson,
    file: 'coverage.json',
    baselineSources,
    knownPages,
    knownModules,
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

Deno.test('isValidCoverageTarget accepts planned pages and known workspace modules only', async () => {
  const [knownPages, knownModules] = await Promise.all([
    readKnownPageAddresses(REPO_ROOT),
    readWorkspaceModules(REPO_ROOT),
  ]);
  assertEquals(
    isValidCoverageTarget('/guides/ui/change-the-theme/', 'page', knownPages, knownModules),
    true,
  );
  assertEquals(
    isValidCoverageTarget('/reference/sdk/', 'reference', knownPages, knownModules),
    true,
  );
  assertEquals(
    isValidCoverageTarget('@netscript/sdk/client', 'reference', knownPages, knownModules),
    true,
  );
  assertEquals(
    isValidCoverageTarget('/reference/nonexistent-pkg/', 'reference', knownPages, knownModules),
    false,
  );
  assertEquals(
    isValidCoverageTarget('/not-a-planned-page/', 'page', knownPages, knownModules),
    false,
  );
  assertEquals(groupForSource('web-layer/how-to/theme-your-app.md#pick-a-preset'), 0);
});

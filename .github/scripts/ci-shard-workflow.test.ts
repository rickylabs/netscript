import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { join, relative } from '@std/path';
import {
  analyzeGarnetReferences,
  detectGarnetTests,
  discoverTests,
  GARNET_ENV_RE,
  GARNET_SHARD_INDEX,
  type ShardManifest,
  validateManifest,
} from './ci-test-shards.ts';
import { HELPER_REGISTERED_MODULES } from './refresh-test-shards.ts';
import { gateArgv } from '../../.llm/tools/gates/catalog.ts';

const ROOT = new URL('../../', import.meta.url);

async function workflow(): Promise<string> {
  // The override runs these exact assertions against origin/main as a negative control.
  return await Deno.readTextFile(
    Deno.env.get('CI_SHARD_WORKFLOW') ?? new URL('.github/workflows/ci.yml', ROOT),
  );
}

function job(source: string, name: string): string {
  const block = source.match(
    new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][a-z0-9-]*:|$(?![\\s\\S]))`, 'm'),
  )?.[1];
  assert(block, `missing job ${name}`);
  return block;
}

Deno.test('regression: required quality freezes the production graph before workspace install', async () => {
  const block = job(await workflow(), 'quality');
  const production = block.match(
    /\s{6}- name: Frozen production dependency install\n([\s\S]*?)(?=\s{6}- name:)/,
  )?.[1];
  assert(production, 'required PR quality must reject production lock drift');
  assertStringIncludes(production, "if: env.RUN_DENO == 'true'");
  assertStringIncludes(production, '.llm/tools/gates/run-gate.ts --gate prod-install');
  assertStringIncludes(production, '--output .llm/tmp/gate-receipts/quality/prod-install.json');
  assertEquals(gateArgv('prod-install'), ['deno', 'task', 'deps:prod-install']);
  assertEquals(production.includes('continue-on-error'), false);
  assert(
    block.indexOf('name: Frozen production dependency install') <
      block.indexOf('name: Install workspace dependencies'),
    'a mutable install must not repair the lock before the frozen gate checks it',
  );
  assertStringIncludes(block, '--gate ci-workflows');
});

Deno.test('runtime assignment covers the complete current root suite exactly once and pins all Garnet tests to shard 1', async () => {
  const manifest: ShardManifest = JSON.parse(
    await Deno.readTextFile(new URL('.github/scripts/ci-test-shards.json', ROOT)),
  );
  const rootPath = new URL(ROOT).pathname;
  const discovered = await discoverTests(rootPath);
  const garnetPaths = await detectGarnetTests(rootPath, discovered);
  assert(garnetPaths.size >= 50, `expected Garnet/Redis tests detected, got ${garnetPaths.size}`);
  const assignment = validateManifest(manifest, discovered, garnetPaths);
  assertEquals(assignment.files.map((file) => file.path), discovered);
  assertEquals(new Set(assignment.files.map((file) => file.path)).size, discovered.length);
  for (const file of assignment.files) {
    if (garnetPaths.has(file.path)) {
      assertEquals(
        file.shard,
        GARNET_SHARD_INDEX,
        `Garnet/Redis test ${file.path} must be pinned to shard ${GARNET_SHARD_INDEX}`,
      );
    }
  }
  const matrix = job(await workflow(), 'check-test-shard');
  const indices = [...matrix.matchAll(/^\s+index: (-?\d+)$/gm)].map((match) => Number(match[1]));
  assertEquals(indices, [0, -1, ...Array.from({ length: manifest.shardCount }, (_, i) => i + 1)]);
  assertStringIncludes(matrix, '--gate fresh-runtime-browser');
  assertStringIncludes(
    matrix,
    "NETSCRIPT_TEST_GARNET_URL: ${{ matrix.index == 1 && 'redis://127.0.0.1:6379' || '' }}",
  );
  assertStringIncludes(
    matrix,
    "NETSCRIPT_TEST_REDIS_URL: ${{ matrix.index == 1 && 'redis://127.0.0.1:6379' || '' }}",
  );
  assertStringIncludes(matrix, "if: env.RUN == 'true' && matrix.index == 1");
  assertEquals(
    discovered.includes('packages/cli/src/kernel/adapters/aspire/docker-topology-fixtures_test.ts'),
    false,
    'non-test fixture module must remain excluded from test discovery',
  );
  for (const helper of HELPER_REGISTERED_MODULES) {
    assert(
      discovered.includes(helper),
      `HELPER_REGISTERED_MODULES entry does not exist in discoverTests(): ${helper}`,
    );
  }
});

Deno.test('repo-wide invariant: every source/test file referencing Garnet/Redis env vars is pinned to shard 1', async () => {
  const rootPath = new URL(ROOT).pathname;
  const discovered = await discoverTests(rootPath);
  const discoveredSet = new Set(discovered);
  const { garnetTests, coveredDirectFiles } = await analyzeGarnetReferences(rootPath, discovered);

  const SKIP = new Set(['node_modules', '.generated', '.git', '.deno', '_fresh', '.output']);
  const offenders: string[] = [];

  async function scan(dir: string): Promise<void> {
    for await (const entry of Deno.readDir(dir)) {
      if (SKIP.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory) {
        await scan(full);
      } else if (entry.isFile && /\.[cm]?[jt]sx?$/.test(entry.name)) {
        const text = await Deno.readTextFile(full);
        if (!GARNET_ENV_RE.test(text)) continue;
        const rel = relative(rootPath, full).replaceAll('\\', '/');
        if (discoveredSet.has(rel)) {
          if (!garnetTests.has(rel)) offenders.push(`test not pinned to shard 1: ${rel}`);
        } else if (!coveredDirectFiles.has(rel)) {
          offenders.push(`helper/fixture not traced to any shard-1 test: ${rel}`);
        }
      }
    }
  }

  for (const top of ['packages', 'plugins', 'apps', 'tools']) {
    await scan(join(rootPath, top));
  }

  assertEquals(
    offenders,
    [],
    `Undetected Garnet/Redis files would skip silently on shards 2-6:\n${offenders.join('\n')}`,
  );
});

Deno.test('required check-test executes an always-run fail-closed matrix + apps-docs aggregator', async () => {
  const source = await workflow();
  const aggregate = job(source, 'check-test');
  assertStringIncludes(aggregate, 'name: check-test');
  assertStringIncludes(aggregate, 'needs: [classify, check-test-shard, apps-docs-test]');
  assertStringIncludes(aggregate, 'always()');
  assertStringIncludes(aggregate, 'SHARDS_RESULT: ${{ needs.check-test-shard.result }}');
  assertStringIncludes(aggregate, 'APPS_DOCS_RESULT: ${{ needs.apps-docs-test.result }}');

  const blockMatch = aggregate.match(/^\s+run: \|\n((?: {10}.*\n?)+)/m);
  assert(blockMatch, 'check-test must have a multiline fail-closed bash predicate');
  const script = blockMatch[1].replace(/^ {10}/gm, '');

  const cases: Array<{
    label: string;
    env: Record<string, string>;
    expectPass: boolean;
  }> = [
    // Shards failure/cancelled/skipped/empty always fails closed.
    ...(['failure', 'cancelled', 'skipped', ''] as const).map((shards) => ({
      label: `shards=${shards || '<empty>'} fails`,
      env: {
        CLASSIFY_RESULT: 'success',
        NEEDS_DENO: 'true',
        NEEDS_APPS_DOCS: 'false',
        SHARDS_RESULT: shards,
        APPS_DOCS_RESULT: 'success',
      },
      expectPass: false,
    })),
    // Classify failure requires apps-docs-test == success (fail-closed).
    {
      label: 'classify failed + apps-docs success passes',
      env: {
        CLASSIFY_RESULT: 'failure',
        NEEDS_DENO: '',
        NEEDS_APPS_DOCS: '',
        SHARDS_RESULT: 'success',
        APPS_DOCS_RESULT: 'success',
      },
      expectPass: true,
    },
    {
      label: 'classify failed + apps-docs skipped fails closed',
      env: {
        CLASSIFY_RESULT: 'failure',
        NEEDS_DENO: '',
        NEEDS_APPS_DOCS: '',
        SHARDS_RESULT: 'success',
        APPS_DOCS_RESULT: 'skipped',
      },
      expectPass: false,
    },
    // Docs-app-only PR (needs_deno=false, needs_apps_docs=true or empty): requires apps-docs-test=success.
    {
      label: 'docs-app PR + apps-docs success passes',
      env: {
        CLASSIFY_RESULT: 'success',
        NEEDS_DENO: 'false',
        NEEDS_APPS_DOCS: 'true',
        SHARDS_RESULT: 'success',
        APPS_DOCS_RESULT: 'success',
      },
      expectPass: true,
    },
    {
      label: 'docs-app PR + apps-docs skipped fails closed',
      env: {
        CLASSIFY_RESULT: 'success',
        NEEDS_DENO: 'false',
        NEEDS_APPS_DOCS: 'true',
        SHARDS_RESULT: 'success',
        APPS_DOCS_RESULT: 'skipped',
      },
      expectPass: false,
    },
    {
      label: 'docs-app PR with empty needs_apps_docs + skipped fails closed',
      env: {
        CLASSIFY_RESULT: 'success',
        NEEDS_DENO: 'false',
        NEEDS_APPS_DOCS: '',
        SHARDS_RESULT: 'success',
        APPS_DOCS_RESULT: 'skipped',
      },
      expectPass: false,
    },
    // Deno-covered or unrelated PR: apps-docs-test may succeed or skip, never fail/cancel/empty.
    {
      label: 'deno PR + apps-docs skipped passes',
      env: {
        CLASSIFY_RESULT: 'success',
        NEEDS_DENO: 'true',
        NEEDS_APPS_DOCS: 'true',
        SHARDS_RESULT: 'success',
        APPS_DOCS_RESULT: 'skipped',
      },
      expectPass: true,
    },
    {
      label: 'deno PR + apps-docs failure fails closed',
      env: {
        CLASSIFY_RESULT: 'success',
        NEEDS_DENO: 'true',
        NEEDS_APPS_DOCS: 'false',
        SHARDS_RESULT: 'success',
        APPS_DOCS_RESULT: 'failure',
      },
      expectPass: false,
    },
    {
      label: 'deno PR + apps-docs cancelled fails closed',
      env: {
        CLASSIFY_RESULT: 'success',
        NEEDS_DENO: 'true',
        NEEDS_APPS_DOCS: 'false',
        SHARDS_RESULT: 'success',
        APPS_DOCS_RESULT: 'cancelled',
      },
      expectPass: false,
    },
  ];

  for (const testCase of cases) {
    const output = await new Deno.Command('bash', {
      args: ['-c', script],
      env: testCase.env,
    }).output();
    assertEquals(output.code, testCase.expectPass ? 0 : 1, testCase.label);
  }
  for (const required of ['quality', 'deps-report', 'apps-docs-test']) {
    assert(job(source, required));
  }
});

Deno.test('regression: matrix Deno cache has one shared key and a single writer', async () => {
  const block = job(await workflow(), 'check-test-shard');
  assertStringIncludes(block, "cache: ${{ env.RUN == 'true' && matrix.index == 0 }}");
  assertStringIncludes(
    block,
    "cache-hash: ${{ env.RUN == 'true' && matrix.index == 0 && format('{0}-{1}', env.DENO_VERSION, hashFiles('deno.lock')) || '' }}\n",
  );
  assertEquals(block.includes("hashFiles('deno.lock') }}-${{ matrix.lane }}"), false);
  const restore = block.match(
    /\s{6}- name: Restore shared Deno modules\n([\s\S]*?)(?=\s{6}- name:)/,
  )?.[1];
  assert(restore, 'non-writer lanes need a read-only restore');
  assertStringIncludes(restore, 'uses: actions/cache/restore@v4');
  assertStringIncludes(
    restore,
    "if: env.RUN == 'true' && matrix.index != 0 && (matrix.index != -1 || env.RUN_FRESH_BROWSER == 'true')",
  );
  assertStringIncludes(
    restore,
    "key: deno-cache-${{ runner.os }}-${{ runner.arch }}-check-test-shard-${{ env.DENO_VERSION }}-${{ hashFiles('deno.lock') }}",
  );
  assertEquals(block.includes('actions/cache/save'), false);
});

Deno.test('regression: Fresh module graph is primed before isolated test and browser lanes', async () => {
  const block = job(await workflow(), 'check-test-shard');
  const primeIndex = block.indexOf('name: Prime Fresh Vite module graph');
  assert(
    primeIndex > 0,
    'Vite lanes must prepare their graph without depending on repo-wide check',
  );
  assert(primeIndex < block.indexOf('name: Measured test shard'));
  assert(primeIndex < block.indexOf('name: Managed form browser regression'));
  assert(primeIndex < block.indexOf('name: Fresh runtime browser regressions'));
});

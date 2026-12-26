import { assertEquals, assertRejects, assertStringIncludes, assertThrows } from '@std/assert';
import {
  balanceTests,
  detectGarnetTests,
  discoverTests,
  GARNET_SHARD_INDEX,
  type ShardManifest,
  validateManifest,
} from './ci-test-shards.ts';
import { parseTimings } from './update-ci-test-shards.ts';
import {
  combineProcessFailures,
  mergeTestReports,
  partitionWorkerBuckets,
  runShard,
} from './run-ci-test-shard.ts';
import {
  HELPER_REGISTERED_MODULES,
  mergeRefreshTimings,
  planRefreshBuckets,
  verifyRegularBucketXml,
} from './refresh-test-shards.ts';
import { gateArgv } from '../../.llm/tools/gates/catalog.ts';

const timings = [
  { path: 'a_test.ts', durationMs: 100, tests: 2 },
  { path: 'b.test.tsx', durationMs: 70, tests: 1 },
  { path: 'test.ts', durationMs: 30, tests: 1 },
];
const fixture = (): ShardManifest => ({
  schemaVersion: 1,
  source: 'measured fixture',
  shardCount: 2,
  files: balanceTests(timings, 2),
});

Deno.test('longest-first assignment balances measured modules deterministically', () => {
  const files = balanceTests(timings, 2);
  assertEquals(files.map((file) => file.shard), [1, 2, 2]);
  assertEquals(balanceTests([...timings].reverse(), 2), files);
  assertThrows(() => balanceTests(timings, 0));
});

Deno.test('runtime coverage tolerates additions, removals, renames and stale assignments', () => {
  const manifest = fixture();
  const paths = timings.map((file) => file.path);
  const discovered = [paths[0], paths[2], 'new_test.ts', 'renamed.test.tsx'];
  const assignment = validateManifest(manifest, discovered);
  assertEquals(assignment.files.map((file) => file.path), [...discovered].sort());
  assertEquals(assignment.unmeasured, ['new_test.ts', 'renamed.test.tsx']);
  assertEquals(assignment.removed, ['b.test.tsx']);
  assertEquals(assignment.files.find((file) => file.path === paths[0])?.durationMs, 100);
  assertEquals(validateManifest(manifest, [...discovered].reverse()), assignment);
  const stale = structuredClone(manifest);
  stale.files[0].shard = 2;
  assertEquals(validateManifest(stale, paths).rebalanced, true);
});

Deno.test('invalid measurements and duplicate weights fail with a refresh hint', () => {
  const manifest = fixture();
  const paths = timings.map((file) => file.path);
  assertThrows(
    () => validateManifest({ ...manifest, files: [...manifest.files, manifest.files[0]] }, paths),
    Error,
    'Duplicate test module. Repair',
  );
  assertThrows(
    () => validateManifest(manifest, [...paths, paths[0]]),
    Error,
    'Duplicate discovery',
  );
  const invalid = structuredClone(manifest);
  invalid.files[0].durationMs = NaN;
  assertThrows(() => validateManifest(invalid, paths), Error, 'Invalid measurement');
});

Deno.test('timing parser retains native module set, test counts and measured durations', () => {
  assertEquals(
    parseTimings(
      '<testsuites><testsuite name="./a_test.ts" tests="2"><testcase name="a" time="0.1"></testcase><testcase name="b" time="0.07"></testcase></testsuite></testsuites>',
    ),
    [{ path: 'a_test.ts', durationMs: 170, tests: 2 }],
  );
  assertThrows(() => parseTimings('<testsuites/>'));
  assertEquals(
    parseTimings(
      '<testsuite name="./ignored_test.ts" tests="1"><testcase name="ignored"><skipped/></testcase></testsuite>',
    ),
    [{ path: 'ignored_test.ts', durationMs: 0, tests: 1 }],
  );
  assertEquals(
    parseTimings(
      '<testsuite name="./nested_test.ts" tests="3"><testcase name="outer" time="0.2"></testcase><testcase name="outer &gt; inner" time="0.1"></testcase><testcase name="outer &gt; inner &gt; deep" time="0.05"></testcase></testsuite>',
    ),
    [{ path: 'nested_test.ts', durationMs: 200, tests: 3 }],
  );
  assertEquals(
    parseTimings(
      '<testsuites><testsuite name="./parent_test.ts" tests="1"><testcase name="outer" time="0.2"></testcase></testsuite><testsuite name="ext:cli/40_test.js" tests="1"><testcase name="outer &gt; inner" time="0.1"></testcase></testsuite></testsuites>',
    ),
    [{ path: 'parent_test.ts', durationMs: 200, tests: 2 }],
  );
  assertEquals(
    parseTimings(
      '<testsuite name="./helper.ts" tests="1"><testcase name="contract" time="0.1"></testcase></testsuite>',
      new Map([[JSON.stringify(['helper.ts', 'contract']), 'contract_test.ts']]),
    ),
    [{ path: 'contract_test.ts', durationMs: 100, tests: 1 }],
  );
});

Deno.test('discovery follows naming and config selectors without picking scratch tests', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${root}/scratch`);
    await Deno.mkdir(`${root}/nested`);
    await Deno.mkdir(`${root}/.hidden`);
    await Deno.mkdir(`${root}/node_modules`);
    await Deno.writeTextFile(
      `${root}/deno.json`,
      '{"workspace":["nested"],"exclude":["scratch/"]}',
    );
    await Deno.writeTextFile(
      `${root}/nested/deno.jsonc`,
      '{/* comment */ "test":{"exclude":["skip_test.ts"]}}',
    );
    for (
      const path of [
        'a_test.ts',
        '.hidden/hidden.test.ts',
        'nested/keep_test.ts',
        'nested/skip_test.ts',
        'scratch/scratch_test.ts',
        'node_modules/vendor_test.ts',
        'unrelated.ts',
      ]
    ) {
      await Deno.writeTextFile(`${root}/${path}`, 'Deno.test("fixture", () => {});');
    }
    assertEquals(await discoverTests(root), [
      '.hidden/hidden.test.ts',
      'a_test.ts',
      'nested/keep_test.ts',
    ]);
    const native = await new Deno.Command(Deno.execPath(), {
      cwd: root,
      args: ['test', '--no-check', '--reporter=junit'],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(native.code, 0, new TextDecoder().decode(native.stderr));
    assertEquals(
      parseTimings(new TextDecoder().decode(native.stdout)).map((file) => file.path).sort(),
      await discoverTests(root),
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('discovery skips .llm/runs bulk tests while explicit CLI paths still execute', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${root}/.llm/runs/slice-1`, { recursive: true });
    await Deno.writeTextFile(`${root}/deno.json`, '{}');
    await Deno.writeTextFile(`${root}/keep_test.ts`, 'Deno.test("keep", () => {});');
    await Deno.writeTextFile(
      `${root}/.llm/runs/slice-1/probe_test.ts`,
      'Deno.test("explicit probe", () => {});',
    );
    assertEquals(await discoverTests(root), ['keep_test.ts']);

    const bulk = await new Deno.Command(Deno.execPath(), {
      cwd: root,
      args: ['test', '--no-check', '--ignore=.llm/runs/', '--reporter=junit'],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(bulk.code, 0, new TextDecoder().decode(bulk.stderr));
    assertEquals(
      parseTimings(new TextDecoder().decode(bulk.stdout)).map((file) => file.path),
      ['keep_test.ts'],
    );

    const explicit = await new Deno.Command(Deno.execPath(), {
      cwd: root,
      args: ['test', '--no-check', '.llm/runs/slice-1/probe_test.ts'],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(explicit.code, 0, new TextDecoder().decode(explicit.stderr));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('shard runner refuses an invalid index before starting tests', async () => {
  await assertRejects(
    () => runShard(0, '.llm/tmp/x-2194/invalid.json'),
    Error,
    'Invalid shard index',
  );
});

Deno.test('shard runner executes an unlisted new module exactly once and propagates failure', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${root}/.github/scripts`, { recursive: true });
    await Deno.mkdir(`${root}/.llm/tools`, { recursive: true });
    await Deno.copyFile(
      new URL('../../.llm/tools/run-deno-test.ts', import.meta.url),
      `${root}/.llm/tools/run-deno-test.ts`,
    );
    await Deno.writeTextFile(
      `${root}/deno.json`,
      JSON.stringify({ imports: { '@std/path': 'jsr:@std/path@1' } }),
    );
    await Deno.writeTextFile(`${root}/pass_test.ts`, 'Deno.test("selected pass", () => {});');
    await Deno.writeTextFile(
      `${root}/fail_test.ts`,
      'Deno.test("selected failure", () => {throw new Error("sentinel");});',
    );
    const manifest: ShardManifest = {
      schemaVersion: 1,
      source: 'runner integration fixture',
      shardCount: 2,
      files: balanceTests([{ path: 'pass_test.ts', durationMs: 1, tests: 1 }, {
        path: 'fail_test.ts',
        durationMs: 1,
        tests: 1,
      }], 2),
    };
    await Deno.writeTextFile(
      `${root}/.github/scripts/ci-test-shards.json`,
      JSON.stringify(manifest),
    );
    // This file is deliberately absent from the checked-in timing manifest.
    await Deno.writeTextFile(`${root}/new_test.ts`, 'Deno.test("unlisted pass", () => {});');
    const assignment = validateManifest(manifest, await discoverTests(root));
    const executed: string[] = [];
    for (const index of [1, 2]) {
      const files = assignment.files.filter((file) => file.shard === index).map((file) =>
        file.path
      );
      const report = `${root}/report-${index}.json`;
      assertEquals(await runShard(index, report, root), files.includes('fail_test.ts') ? 1 : 0);
      const result = JSON.parse(await Deno.readTextFile(report));
      assertEquals(result.summary.totalResults, files.length);
      assertEquals(result.command.slice(-files.length - 1), ['--allow-all', ...files]);
      executed.push(...files);
    }
    assertEquals(executed.sort(), ['fail_test.ts', 'new_test.ts', 'pass_test.ts']);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('detectGarnetTests finds direct, transitive helper, dynamic import, resolve, and fixture-URL Garnet consumers without cycling', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${root}/helpers`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/helpers/redis-env.ts`,
      "export const url = Deno.env.get('NETSCRIPT_TEST_GARNET_URL');\n",
    );
    await Deno.writeTextFile(
      `${root}/helpers/cycle-a.ts`,
      "import './cycle-b.ts';\nexport const a = 1;\n",
    );
    await Deno.writeTextFile(
      `${root}/helpers/cycle-b.ts`,
      "import './cycle-a.ts';\nexport const b = 2;\n",
    );
    await Deno.writeTextFile(
      `${root}/direct_test.ts`,
      "const u = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');\n",
    );
    await Deno.writeTextFile(
      `${root}/transitive_test.ts`,
      "import { url } from './helpers/redis-env.ts';\nconsole.log(url);\n",
    );
    await Deno.writeTextFile(
      `${root}/dynamic_import_test.ts`,
      "const mod = await import('./helpers/redis-env.ts');\nconsole.log(mod);\n",
    );
    await Deno.writeTextFile(
      `${root}/meta_resolve_test.ts`,
      "const resolved = import.meta.resolve('./helpers/redis-env.ts');\nconsole.log(resolved);\n",
    );
    await Deno.writeTextFile(
      `${root}/fixture_url_test.ts`,
      "const script = new URL('./helpers/redis-env.ts', import.meta.url);\nconsole.log(script);\n",
    );
    await Deno.writeTextFile(
      `${root}/pure_test.ts`,
      "import { a } from './helpers/cycle-a.ts';\nconsole.log(a);\n",
    );
    const detected = await detectGarnetTests(root, [
      'direct_test.ts',
      'dynamic_import_test.ts',
      'fixture_url_test.ts',
      'meta_resolve_test.ts',
      'pure_test.ts',
      'transitive_test.ts',
    ]);
    assertEquals([...detected].sort(), [
      'direct_test.ts',
      'dynamic_import_test.ts',
      'fixture_url_test.ts',
      'meta_resolve_test.ts',
      'transitive_test.ts',
    ]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('balanceTests pins Garnet modules to shard 1 and partitionWorkerBuckets keeps them serial in worker 0', () => {
  const sample = [
    { path: 'g1_test.ts', durationMs: 40, tests: 1 },
    { path: 'g2_test.ts', durationMs: 30, tests: 1 },
    { path: 'u1_test.ts', durationMs: 60, tests: 1 },
    { path: 'u2_test.ts', durationMs: 50, tests: 1 },
    { path: 'u3_test.ts', durationMs: 20, tests: 1 },
  ];
  const garnet = new Set(['g1_test.ts', 'g2_test.ts']);
  const balanced = balanceTests(sample, 3, garnet);
  assertEquals(balanced.find((f) => f.path === 'g1_test.ts')?.shard, GARNET_SHARD_INDEX);
  assertEquals(balanced.find((f) => f.path === 'g2_test.ts')?.shard, GARNET_SHARD_INDEX);

  const buckets = partitionWorkerBuckets(
    sample.map((s) => ({ ...s, shard: 1 })),
    3,
    garnet,
  );
  assertEquals(buckets.length, 3);
  assertEquals(buckets[0].includes('g1_test.ts'), true);
  assertEquals(buckets[0].includes('g2_test.ts'), true);
  assertEquals(buckets.slice(1).flat().some((p) => garnet.has(p)), false);
});

Deno.test('runShard isolates Deno.env across parallel OS workers and merges structured reports', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${root}/.github/scripts`, { recursive: true });
    await Deno.mkdir(`${root}/.llm/tools`, { recursive: true });
    await Deno.copyFile(
      new URL('../../.llm/tools/run-deno-test.ts', import.meta.url),
      `${root}/.llm/tools/run-deno-test.ts`,
    );
    await Deno.writeTextFile(
      `${root}/deno.json`,
      JSON.stringify({ imports: { '@std/path': 'jsr:@std/path@1' } }),
    );
    await Deno.writeTextFile(
      `${root}/env_a_test.ts`,
      `Deno.test("env a", async () => {
        Deno.env.set("ISOLATION_PROBE", "A");
        await new Promise((r) => setTimeout(r, 40));
        if (Deno.env.get("ISOLATION_PROBE") !== "A") throw new Error("env leaked");
      });`,
    );
    await Deno.writeTextFile(
      `${root}/env_b_test.ts`,
      `Deno.test("env b", async () => {
        Deno.env.set("ISOLATION_PROBE", "B");
        await new Promise((r) => setTimeout(r, 40));
        if (Deno.env.get("ISOLATION_PROBE") !== "B") throw new Error("env leaked");
      });`,
    );
    await Deno.writeTextFile(
      `${root}/fail_c_test.ts`,
      'Deno.test("fail c", () => { throw new Error("shared boom"); });',
    );
    const manifest: ShardManifest = {
      schemaVersion: 1,
      source: 'parallel worker fixture',
      shardCount: 1,
      files: [
        { path: 'env_a_test.ts', durationMs: 100, tests: 1, shard: 1 },
        { path: 'env_b_test.ts', durationMs: 100, tests: 1, shard: 1 },
        { path: 'fail_c_test.ts', durationMs: 50, tests: 1, shard: 1 },
      ],
    };
    await Deno.writeTextFile(
      `${root}/.github/scripts/ci-test-shards.json`,
      JSON.stringify(manifest),
    );
    const reportPath = `${root}/merged.json`;
    const code = await runShard(1, reportPath, root, { workers: 2 });
    assertEquals(code, 1);
    const merged = JSON.parse(await Deno.readTextFile(reportPath));
    assertEquals(merged.schemaVersion, 1);
    assertEquals(merged.exitCode, 1);
    assertEquals(merged.summary, {
      passed: 2,
      failed: 1,
      ignored: 0,
      totalResults: 3,
      uniqueFailures: 1,
    });
    assertEquals(merged.failures[0].count, 1);
    assertEquals(merged.command.slice(-4), [
      '--allow-all',
      'env_a_test.ts',
      'env_b_test.ts',
      'fail_c_test.ts',
    ]);

    // Verify mergeTestReports deduplicates identical failure messages across workers.
    const deduped = mergeTestReports([merged, merged], {
      command: merged.command,
      cwd: merged.cwd,
      durationMs: 10,
      exitCode: 1,
    });
    assertEquals(deduped.summary.failed, 2);
    assertEquals(deduped.summary.uniqueFailures, 1);
    assertEquals(deduped.failures[0].count, 2);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('regression: gateArgv(test-shard) runs as a subprocess with catalog permissions both with and without CI_SHARD_WORKERS', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${root}/.github/scripts`, { recursive: true });
    await Deno.mkdir(`${root}/.llm/tools`, { recursive: true });
    for (const script of ['ci-test-shards.ts', 'run-ci-test-shard.ts']) {
      await Deno.copyFile(
        new URL(`./${script}`, import.meta.url),
        `${root}/.github/scripts/${script}`,
      );
    }
    await Deno.copyFile(
      new URL('../../.llm/tools/run-deno-test.ts', import.meta.url),
      `${root}/.llm/tools/run-deno-test.ts`,
    );
    await Deno.writeTextFile(
      `${root}/deno.json`,
      JSON.stringify({ imports: { '@std/path': 'jsr:@std/path@1' } }),
    );
    await Deno.writeTextFile(`${root}/one_test.ts`, 'Deno.test("one", () => {});');
    await Deno.writeTextFile(`${root}/two_test.ts`, 'Deno.test("two", () => {});');
    const manifest: ShardManifest = {
      schemaVersion: 1,
      source: 'catalog subprocess fixture',
      shardCount: 1,
      files: [
        { path: 'one_test.ts', durationMs: 50, tests: 1, shard: 1 },
        { path: 'two_test.ts', durationMs: 50, tests: 1, shard: 1 },
      ],
    };
    await Deno.writeTextFile(
      `${root}/.github/scripts/ci-test-shards.json`,
      JSON.stringify(manifest),
    );

    for (const envValue of [undefined, '2']) {
      const reportPath = `${root}/report-${envValue ?? 'unset'}.json`;
      const [cmd, ...args] = gateArgv('test-shard', ['1', '--report-output', reportPath]);
      const env = { ...Deno.env.toObject() };
      if (envValue === undefined) delete env.CI_SHARD_WORKERS;
      else env.CI_SHARD_WORKERS = envValue;
      const out = await new Deno.Command(cmd === 'deno' ? Deno.execPath() : cmd, {
        cwd: root,
        args,
        env,
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      const stderr = new TextDecoder().decode(out.stderr);
      assertEquals(out.code, 0, `CI_SHARD_WORKERS=${envValue ?? '<unset>'}: ${stderr}`);
      const parsed = JSON.parse(await Deno.readTextFile(reportPath));
      assertEquals(parsed.summary, {
        passed: 2,
        failed: 0,
        ignored: 0,
        totalResults: 2,
        uniqueFailures: 0,
      });
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('mergeTestReports preserves every worker processFailure and missing-report error', () => {
  const makeReport = (reason: string, stderrTail: string) => ({
    schemaVersion: 1 as const,
    command: ['deno', 'test'],
    cwd: '/tmp',
    exitCode: 1,
    durationMs: 10,
    summary: { passed: 0, failed: 0, ignored: 0, totalResults: 0, uniqueFailures: 0 },
    failures: [],
    processFailure: {
      reason,
      stdout: { bytes: 0, sha256: '', tail: '', truncated: false },
      stderr: { bytes: stderrTail.length, sha256: 'abc', tail: stderrTail, truncated: false },
    },
  });
  const missingFailure = {
    reason: 'Shard 1 worker 2 exited 137 without emitting a structured test report',
    stdout: { bytes: 0, sha256: '', tail: '', truncated: false },
    stderr: { bytes: 0, sha256: '', tail: '', truncated: false },
  };
  const merged = mergeTestReports(
    [makeReport('worker 0 panic', 'panic-zero'), makeReport('worker 1 oom', 'oom-one')],
    {
      command: ['deno', 'test'],
      cwd: '/tmp',
      durationMs: 25,
      exitCode: 1,
      extraProcessFailures: [missingFailure],
    },
  );
  assertStringIncludes(merged.processFailure?.reason ?? '', 'worker 0 panic');
  assertStringIncludes(merged.processFailure?.reason ?? '', 'worker 1 oom');
  assertStringIncludes(merged.processFailure?.reason ?? '', 'worker 2 exited 137');
  assertStringIncludes(merged.processFailure?.stderr.tail ?? '', 'panic-zero');
  assertStringIncludes(merged.processFailure?.stderr.tail ?? '', 'oom-one');
  assertEquals(combineProcessFailures([]), undefined);
});

Deno.test('refresh-test-shards plans duration-balanced buckets and fails closed on missing or incomplete XMLs', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${root}/.github/scripts`, { recursive: true });
    for (const helper of HELPER_REGISTERED_MODULES) {
      const full = `${root}/${helper}`;
      await Deno.mkdir(full.slice(0, full.lastIndexOf('/')), { recursive: true });
      await Deno.writeTextFile(full, 'Deno.test("helper", () => {});');
    }
    await Deno.writeTextFile(`${root}/a_test.ts`, 'Deno.test("a", () => {});');
    await Deno.writeTextFile(`${root}/b_test.ts`, 'Deno.test("b", () => {});');
    await Deno.writeTextFile(
      `${root}/garnet_test.ts`,
      'const u = Deno.env.get("NETSCRIPT_TEST_GARNET_URL"); void u; Deno.test("g", () => {});',
    );
    const discovered = await discoverTests(root);
    const garnet = await detectGarnetTests(root, discovered);
    const prior: ShardManifest = {
      schemaVersion: 1,
      source: 'stale prior',
      shardCount: 2,
      files: [
        { path: 'a_test.ts', durationMs: 5000, tests: 1, shard: 1 },
        { path: 'b_test.ts', durationMs: 5000, tests: 1, shard: 2 },
        { path: 'garnet_test.ts', durationMs: 1000, tests: 1, shard: 1 },
        ...HELPER_REGISTERED_MODULES.map((path) => ({ path, durationMs: 10, tests: 1, shard: 1 })),
      ],
    };
    await Deno.writeTextFile(
      `${root}/.github/scripts/ci-test-shards.json`,
      JSON.stringify(prior),
    );
    const plan = planRefreshBuckets(discovered, garnet, prior, 2);
    assertEquals(plan.buckets.get(1)?.includes('garnet_test.ts'), true);
    assertEquals(plan.buckets.get(2)?.includes('garnet_test.ts'), false);
    assertEquals(plan.helperModules.length, HELPER_REGISTERED_MODULES.length);

    const xmlDir = `${root}/xml`;
    await Deno.mkdir(xmlDir, { recursive: true });
    // Missing XML fails closed.
    await assertRejects(
      () => verifyRegularBucketXml(`${xmlDir}/missing.xml`, ['a_test.ts'], 'bucket-1'),
      Error,
      'Missing JUnit XML',
    );
    // Empty XML fails closed.
    await Deno.writeTextFile(`${xmlDir}/empty.xml`, '');
    await assertRejects(
      () => verifyRegularBucketXml(`${xmlDir}/empty.xml`, ['a_test.ts'], 'bucket-1'),
      Error,
      'Empty JUnit XML',
    );
    // Incomplete coverage (module dropped from XML) fails closed.
    await Deno.writeTextFile(
      `${xmlDir}/partial.xml`,
      '<testsuites><testsuite name="./a_test.ts" tests="1"><testcase name="a" time="0.2"></testcase></testsuite></testsuites>',
    );
    await assertRejects(
      () => verifyRegularBucketXml(`${xmlDir}/partial.xml`, ['a_test.ts', 'b_test.ts'], 'bucket-1'),
      Error,
      'missing=[b_test.ts]',
    );

    // Populate complete fresh XMLs for all buckets and helpers; merge must replace stale weights.
    for (const [idx, files] of plan.buckets.entries()) {
      const suites = files.map((file) =>
        `<testsuite name="./${file}" tests="1"><testcase name="t" time="0.05"></testcase></testsuite>`
      ).join('');
      await Deno.writeTextFile(`${xmlDir}/bucket-${idx}.xml`, `<testsuites>${suites}</testsuites>`);
    }
    const helperManifest = [];
    for (const [idx, mod] of plan.helperModules.entries()) {
      const file = `helper-${idx}.xml`;
      await Deno.writeTextFile(
        `${xmlDir}/${file}`,
        `<testsuites><testsuite name="./helper.ts" tests="1"><testcase name="h-${idx}" time="0.02"></testcase></testsuite></testsuites>`,
      );
      helperManifest.push({ module: mod, file });
    }
    await Deno.writeTextFile(`${xmlDir}/helper-manifest.json`, JSON.stringify(helperManifest));

    const summary = await mergeRefreshTimings(xmlDir, 'fresh weekly test', root, 2);
    assertEquals(summary.modules, discovered.length);
    const updated: ShardManifest = JSON.parse(
      await Deno.readTextFile(`${root}/.github/scripts/ci-test-shards.json`),
    );
    assertEquals(updated.source, 'fresh weekly test');
    // Stale 5000ms duration must be replaced with fresh 50ms duration.
    assertEquals(updated.files.find((f) => f.path === 'a_test.ts')?.durationMs, 50);

    // Removing one bucket XML must cause mergeRefreshTimings to fail closed.
    await Deno.remove(`${xmlDir}/bucket-2.xml`);
    await assertRejects(
      () => mergeRefreshTimings(xmlDir, 'fresh weekly test', root, 2),
      Error,
      'Missing JUnit XML for bucket-2',
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

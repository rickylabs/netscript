import { assert, assertEquals, assertThrows } from '@std/assert';
import { join } from '@std/path';
import {
  buildValidateCommand,
  ensureHarnessCheckout,
  HARNESS_CACHE_ROOT,
  HARNESS_CLI_REL_PATH,
  HARNESS_REF_KEY,
  harnessCacheDir,
  harnessCliEntrypoint,
  parseHarnessRef,
  REPOSITORY_ROOT_PATH,
  TOOLCHAIN_ENV_PATH,
} from './validate.ts';

const SAMPLE_SHA = '0123456789abcdef0123456789abcdef01234567';

Deno.test('parseHarnessRef reads NETSCRIPT_HARNESS_REF from toolchain.env text', () => {
  const sample = [
    '# comment',
    'NETSCRIPT_DENO_VERSION=v2.9.8',
    `${HARNESS_REF_KEY}=${SAMPLE_SHA}`,
    'NETSCRIPT_ASPIRE_SDK_VERSION=17.0.0',
  ].join('\n');
  assertEquals(parseHarnessRef(sample), SAMPLE_SHA);
  assertEquals(parseHarnessRef(`${HARNESS_REF_KEY}=${SAMPLE_SHA}\r\n`), SAMPLE_SHA);
});

Deno.test('parseHarnessRef rejects missing, empty, or non-SHA values', () => {
  assertThrows(() => parseHarnessRef('NETSCRIPT_DENO_VERSION=v2.9.8\n'), RangeError, 'missing');
  assertThrows(() => parseHarnessRef(`${HARNESS_REF_KEY}=\n`), RangeError, '40-character');
  assertThrows(() => parseHarnessRef(`${HARNESS_REF_KEY}=main\n`), RangeError, '40-character');
  assertThrows(
    () => parseHarnessRef(`${HARNESS_REF_KEY}=${SAMPLE_SHA.slice(0, 12)}\n`),
    RangeError,
    '40-character',
  );
  assertThrows(
    () => parseHarnessRef(`${HARNESS_REF_KEY}=${SAMPLE_SHA.toUpperCase()}\n`),
    RangeError,
    '40-character',
  );
});

Deno.test('the repository .github/toolchain.env declares a valid Harness pin', async () => {
  const envText = await Deno.readTextFile(join(REPOSITORY_ROOT_PATH, TOOLCHAIN_ENV_PATH));
  const ref = parseHarnessRef(envText);
  assert(/^[0-9a-f]{40}$/.test(ref));
});

Deno.test('harnessCacheDir and harnessCliEntrypoint resolve under .llm/tmp/harness-src/<sha>', () => {
  const dir = harnessCacheDir('/repo', SAMPLE_SHA);
  assertEquals(dir, join('/repo', HARNESS_CACHE_ROOT, SAMPLE_SHA));
  assertEquals(harnessCliEntrypoint(dir), join(dir, HARNESS_CLI_REL_PATH));
  assertThrows(() => harnessCacheDir('/repo', '../escape'), RangeError, 'invalid Harness ref');
});

Deno.test('buildValidateCommand defaults --root to the repository root and preserves flags', () => {
  const harnessDir = harnessCacheDir('/repo', SAMPLE_SHA);
  assertEquals(buildValidateCommand(harnessDir, '/repo'), {
    cmd: 'deno',
    args: [
      'run',
      '--no-config',
      '--no-lock',
      '--unstable-sloppy-imports',
      '--allow-read',
      '--allow-env',
      harnessCliEntrypoint(harnessDir),
      'validate',
      '--root',
      '/repo',
    ],
  });

  assertEquals(buildValidateCommand(harnessDir, '/repo', ['--json']).args, [
    'run',
    '--no-config',
    '--no-lock',
    '--unstable-sloppy-imports',
    '--allow-read',
    '--allow-env',
    harnessCliEntrypoint(harnessDir),
    'validate',
    '--root',
    '/repo',
    '--json',
  ]);
});

Deno.test('buildValidateCommand respects caller --root and --help without duplicating --root', () => {
  const harnessDir = harnessCacheDir('/repo', SAMPLE_SHA);
  assertEquals(buildValidateCommand(harnessDir, '/repo', ['--root', '/scratch']).args, [
    'run',
    '--no-config',
    '--no-lock',
    '--unstable-sloppy-imports',
    '--allow-read',
    '--allow-env',
    harnessCliEntrypoint(harnessDir),
    'validate',
    '--root',
    '/scratch',
  ]);
  assertEquals(buildValidateCommand(harnessDir, '/repo', ['--root=/scratch', '--json']).args, [
    'run',
    '--no-config',
    '--no-lock',
    '--unstable-sloppy-imports',
    '--allow-read',
    '--allow-env',
    harnessCliEntrypoint(harnessDir),
    'validate',
    '--root=/scratch',
    '--json',
  ]);
  assertEquals(buildValidateCommand(harnessDir, '/repo', ['--help']).args, [
    'run',
    '--no-config',
    '--no-lock',
    '--unstable-sloppy-imports',
    '--allow-read',
    '--allow-env',
    harnessCliEntrypoint(harnessDir),
    'validate',
    '--help',
  ]);
});

Deno.test('deno.json wires harness:config:validate to .llm/tools/harness-config/validate.ts', async () => {
  const config = JSON.parse(await Deno.readTextFile(join(REPOSITORY_ROOT_PATH, 'deno.json'))) as {
    tasks: Record<string, string>;
  };
  assertEquals(
    config.tasks['harness:config:validate'],
    'deno run --no-lock --allow-read --allow-write --allow-run=git,deno .llm/tools/harness-config/validate.ts',
  );
});

Deno.test('ensureHarnessCheckout reuses an already-populated cache without network access', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'harness-validate-cache-' });
  try {
    const cached = harnessCacheDir(dir, SAMPLE_SHA);
    const entrypoint = harnessCliEntrypoint(cached);
    await Deno.mkdir(join(cached, 'packages/routing/src/adapters/cli'), { recursive: true });
    await Deno.writeTextFile(entrypoint, '// cached stub\n');
    const resolved = await ensureHarnessCheckout(dir, SAMPLE_SHA, 'https://invalid.example/unused');
    assertEquals(resolved, cached);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

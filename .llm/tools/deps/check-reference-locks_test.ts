import { assertEquals, assertStringIncludes } from '@std/assert';
import { fromFileUrl, join, toFileUrl } from '@std/path';
import { generateCliAssets } from '../generate-publish-assets.ts';
import { prepareRelease, runCommand } from '../release/prepare-release.ts';
import { checkReadmeReferenceLock } from './readme-reference-lock.ts';
import {
  checkDesktopReferenceLock,
  checkReferenceLock,
  REFERENCE_LOCK_CHECKS,
} from './check-reference-locks.ts';
import {
  coordinateVersionBump,
  MAINTAINED_REFERENCE_LOCK_FILES,
  parseSemver,
} from './bump-version.ts';

Deno.test('frozen reference checks and coordinated bump cover exactly the same lock set', () => {
  assertEquals(
    Object.keys(REFERENCE_LOCK_CHECKS).sort(),
    [...MAINTAINED_REFERENCE_LOCK_FILES].sort(),
  );
});

Deno.test('reference lock guard rejects range drift without rewriting the lock', async () => {
  const reference = await Deno.makeTempDir();
  try {
    const config = { imports: { assert: 'jsr:@std/assert@1.0.19' } };
    await Deno.writeTextFile(join(reference, 'deno.json'), JSON.stringify(config));
    await Deno.writeTextFile(join(reference, 'stream-react.fixture.ts'), "import 'assert';\n");
    const installed = await new Deno.Command(Deno.execPath(), {
      cwd: reference,
      args: ['install', '--lock=deno.lock', '--entrypoint', 'stream-react.fixture.ts'],
      stdout: 'null',
      stderr: 'piped',
    }).output();
    assertEquals(installed.code, 0, new TextDecoder().decode(installed.stderr));
    const lockPath = join(reference, 'deno.lock');
    const locked = await Deno.readTextFile(lockPath);
    assertEquals(await checkReferenceLock(reference), true);
    config.imports.assert = 'jsr:@std/assert@^1.0.19';
    await Deno.writeTextFile(join(reference, 'deno.json'), JSON.stringify(config));
    assertEquals(await checkReferenceLock(reference), false);
    assertEquals(await Deno.readTextFile(lockPath), locked);
  } finally {
    await Deno.remove(reference, { recursive: true });
  }
});

Deno.test('committed Expo reference lock matches its current workspace source graph', async () => {
  const reference = fromFileUrl(
    new URL('../../../resources/examples/expo-streams', import.meta.url),
  );
  assertEquals(await checkReferenceLock(reference), true);
});

Deno.test('reference lock guard checks scratch-probe entrypoints and rejects npm drift', async () => {
  const reference = await Deno.makeTempDir({ prefix: 'probe-reference-lock-' });
  try {
    const rootConfig = JSON.parse(
      await Deno.readTextFile(new URL('../../../deno.json', import.meta.url)),
    ) as { catalog: Record<string, string> };
    const committed = JSON.parse(
      await Deno.readTextFile(new URL('../../../deno.lock', import.meta.url)),
    );
    const specifier = `npm:@orpc/client@${rootConfig.catalog['@orpc/client']}`;
    const version = committed.specifiers[specifier];
    assertEquals(typeof version, 'string', `Expected committed lock resolution for ${specifier}`);
    const lock = {
      version: committed.version,
      specifiers: { [specifier]: version },
      npm: committed.npm,
      workspace: { dependencies: [specifier] },
    };
    const lockPath = join(reference, 'deno.lock');
    await Deno.writeTextFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    const config = { imports: { dependency: specifier } };
    await Deno.writeTextFile(join(reference, 'deno.json'), JSON.stringify(config));
    await Deno.writeTextFile(join(reference, 'probe.ts'), "import 'dependency';\n");
    const locked = await Deno.readTextFile(lockPath);
    assertEquals(await checkReferenceLock(reference, ['probe.ts']), true);
    const absentSpecifier = 'npm:@orpc/client@1.16.5';
    assertEquals(absentSpecifier in lock.specifiers, false);
    config.imports.dependency = absentSpecifier;
    await Deno.writeTextFile(join(reference, 'deno.json'), JSON.stringify(config));
    assertEquals(await checkReferenceLock(reference, ['probe.ts']), false);
    assertEquals(await Deno.readTextFile(lockPath), locked);
  } finally {
    await Deno.remove(reference, { recursive: true });
  }
});

Deno.test('desktop scratch reference lock matches its prepared source and catalog graph', async () => {
  const repoRoot = fromFileUrl(new URL('../../../', import.meta.url));
  const lockPath = join(repoRoot, 'packages/cli/e2e/fixtures/desktop-native/deno.lock');
  const locked = await Deno.readTextFile(lockPath);
  assertEquals(await checkDesktopReferenceLock(repoRoot), true);
  assertEquals(await Deno.readTextFile(lockPath), locked);
});

Deno.test('reference freshness command checks every committed resolution context', async () => {
  const readme = fromFileUrl(
    new URL('../../../packages/cli/e2e/fixtures/clean-clone-readme/deno.lock', import.meta.url),
  );
  const locked = await Deno.readTextFile(readme);
  const result = await new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '--allow-read',
      '--allow-write',
      '--allow-run',
      fromFileUrl(new URL('./check-reference-locks.ts', import.meta.url)),
    ],
    cwd: fromFileUrl(new URL('../../../', import.meta.url)),
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stdout = new TextDecoder().decode(result.stdout);
  const stderr = new TextDecoder().decode(result.stderr);
  assertEquals(result.code, 0, stderr);
  assertStringIncludes(stdout, 'reference-lock PASS locks=4');
  assertEquals(await Deno.readTextFile(readme), locked);
});

Deno.test('dry-run coordinated bump preserves all frozen reference installs in a disposable copy', async () => {
  const root = fromFileUrl(new URL('../../../', import.meta.url));
  const copy = await Deno.makeTempDir({ prefix: 'reference-release-bump-' });
  try {
    // Stream only the tracked resolver inputs, excluding run evidence and local build state.
    const archive = new Deno.Command('git', {
      cwd: root,
      args: [
        'archive',
        'HEAD',
        'deno.json',
        'deno.lock',
        'apps',
        'packages',
        'plugins',
        'resources',
      ],
      stdout: 'piped',
      stderr: 'inherit',
    }).spawn();
    const extract = new Deno.Command('tar', {
      args: ['-x', '-C', copy],
      stdin: 'piped',
      stdout: 'null',
      stderr: 'inherit',
    }).spawn();
    await archive.stdout.pipeTo(extract.stdin);
    assertEquals((await archive.status).code, 0);
    assertEquals((await extract.status).code, 0);
    const manifest = JSON.parse(await Deno.readTextFile(join(copy, 'deno.json')));
    const current = parseSemver(manifest.version);
    const next = `${current.major}.${current.minor}.${current.patch + 1}`;
    // Exercise the production order. Only the CLI identity and lock gates need
    // real generators in this archive of consumer inputs.
    let checked = false;
    await prepareRelease(copy, next, 'reference-lock rehearsal', 'stable', {
      bump: coordinateVersionBump,
      findResidue: () => Promise.resolve([]),
      runCommand: async (command, args, cwd) => {
        if (args[1] === 'gen:publish-assets') {
          const path = join(cwd, 'packages/cli/e2e/fixtures/clean-clone-readme/deno.lock');
          const bumped = await Deno.readTextFile(path);
          assertStringIncludes(bumped, `jsr:@netscript/contracts@${next}`);
          // A stale CLI must fail without silently repairing the bumped fixture.
          assertEquals(await checkReadmeReferenceLock(cwd), false);
          assertEquals(await Deno.readTextFile(path), bumped);
          await generateCliAssets(toFileUrl(cwd + '/'), false);
        }
        if (args[1] === 'deps:check:reference-locks') {
          const result = await runCommand(command, [
            'run',
            '--allow-read',
            '--allow-write',
            '--allow-run',
            fromFileUrl(new URL('./check-reference-locks.ts', import.meta.url)),
          ], cwd);
          assertEquals(result.code, 0, result.stderr);
          assertStringIncludes(result.stdout, 'reference-lock PASS locks=4');
          checked = true;
          return result;
        }
        return { code: 0, stdout: '', stderr: '' };
      },
    });
    assertEquals(checked, true);
  } finally {
    await Deno.remove(copy, { recursive: true });
  }
});

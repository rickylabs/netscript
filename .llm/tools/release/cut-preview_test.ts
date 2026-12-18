import { assert, assertEquals, assertRejects } from '@std/assert';
import { cutPreviewRelease } from './cut-preview.ts';
import { runCommand } from './prepare-release.ts';
import { TRUSTED_PREVIEW_PATHS, verifyPreviewTagIdentity } from './preview.ts';

const FIXTURE_TRUSTED_PATHS = [
  '.github/workflows/release-preview-controller.yml',
  '.github/workflows/release-preview-publish.yml',
  '.llm/tools/release/preview.ts',
] as const;

Deno.test('every path in TRUSTED_PREVIEW_PATHS exists in the repository', async () => {
  for (const relPath of TRUSTED_PREVIEW_PATHS) {
    const stat = await Deno.stat(relPath);
    assert(stat.isFile, `Expected TRUSTED_PREVIEW_PATHS entry to be a file: ${relPath}`);
  }
});

async function initPreviewFixtureRepo(): Promise<{
  bareRemote: string;
  workDir: string;
  shaMain: string;
  shaNext: string;
}> {
  const bareRemote = await Deno.makeTempDir({ prefix: 'netscript-cut-preview-remote-' });
  const workDir = await Deno.makeTempDir({ prefix: 'netscript-cut-preview-work-' });

  const git = async (cwd: string, ...args: string[]) => {
    const res = await runCommand('git', args, cwd);
    assertEquals(res.code, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
    return res.stdout.trim();
  };

  await git(bareRemote, 'init', '--bare', '-b', 'main');
  await git(workDir, 'init', '-b', 'main');
  await git(workDir, 'config', 'user.name', 'Test');
  await git(workDir, 'config', 'user.email', 'test@example.com');
  await git(workDir, 'remote', 'add', 'origin', bareRemote);

  await Deno.mkdir(`${workDir}/.github/workflows`, { recursive: true });
  await Deno.mkdir(`${workDir}/.llm/tools/release`, { recursive: true });
  await Deno.mkdir(`${workDir}/packages/mcp`, { recursive: true });
  await Deno.mkdir(`${workDir}/packages/cli`, { recursive: true });
  await Deno.mkdir(`${workDir}/plugins`, { recursive: true });

  await Deno.writeTextFile(
    `${workDir}/.github/workflows/release-preview-controller.yml`,
    'name: release-preview-controller\n',
  );
  await Deno.writeTextFile(
    `${workDir}/.github/workflows/release-preview-publish.yml`,
    'name: release-preview-publish\n',
  );
  await Deno.writeTextFile(
    `${workDir}/.llm/tools/release/preview.ts`,
    'export const trusted = 1;\n',
  );
  await Deno.writeTextFile(
    `${workDir}/deno.json`,
    JSON.stringify({ version: '0.0.12', workspace: ['packages/*'] }, null, 2),
  );
  await Deno.writeTextFile(
    `${workDir}/packages/mcp/deno.json`,
    JSON.stringify({ name: '@netscript/mcp', version: '0.0.12', exports: './mod.ts' }, null, 2),
  );
  await Deno.writeTextFile(`${workDir}/packages/mcp/mod.ts`, 'export const mcp = 1;\n');
  await Deno.writeTextFile(
    `${workDir}/packages/cli/deno.json`,
    JSON.stringify({ name: '@netscript/cli', version: '0.0.12', exports: './mod.ts' }, null, 2),
  );
  await Deno.writeTextFile(
    `${workDir}/packages/cli/mod.ts`,
    "import { mcp } from '@netscript/mcp';\nexport const cli = mcp;\n",
  );

  await git(workDir, 'add', '-A');
  await git(workDir, 'commit', '-m', 'chore: initial main');
  const shaMain = await git(workDir, 'rev-parse', 'HEAD');
  await git(workDir, 'push', '-u', 'origin', 'main');

  // Create next branch with a feature commit S (preserving trusted workflow parity).
  await git(workDir, 'checkout', '-b', 'next', shaMain);
  await Deno.writeTextFile(`${workDir}/packages/mcp/mod.ts`, 'export const mcp = 2;\n');
  await git(workDir, 'add', 'packages/mcp/mod.ts');
  await git(workDir, 'commit', '-m', 'feat: next candidate S');
  const shaNext = await git(workDir, 'rev-parse', 'HEAD');
  await git(workDir, 'push', '-u', 'origin', 'next');

  // Return to main like release-preview-controller.yml.
  await git(workDir, 'checkout', 'main');

  return { bareRemote, workDir, shaMain, shaNext };
}

Deno.test('cutPreviewRelease creates detached R off next, builds and verifies manifest, and pushes only refs/tags/preview-*', async () => {
  const { bareRemote, workDir, shaMain, shaNext } = await initPreviewFixtureRepo();
  try {
    const mockPrepare = async (root: string, version: string) => {
      const files = [
        `${root}/deno.json`,
        `${root}/packages/mcp/deno.json`,
        `${root}/packages/cli/deno.json`,
      ];
      for (const file of files) {
        const parsed = JSON.parse(await Deno.readTextFile(file)) as Record<string, unknown>;
        parsed.version = version;
        await Deno.writeTextFile(file, `${JSON.stringify(parsed, null, 2)}\n`);
      }
      return { oldVersion: '0.0.12', newVersion: version, files };
    };

    const result = await cutPreviewRelease(
      {
        root: workDir,
        version: '0.1.0-alpha.1',
        stage: 'alpha',
        sourceCommitSha: shaNext,
        trustedWorkflowRevision: shaMain,
        includedPrs: ['#3023', '#3025'],
        migrationNotes: ['Fresh 3 + Vite 8'],
        trustedPaths: FIXTURE_TRUSTED_PATHS,
      },
      { prepare: mockPrepare, runner: runCommand },
    );

    assertEquals(result.version, '0.1.0-alpha.1');
    assertEquals(result.tag, 'preview-0.1.0-alpha.1');
    assertEquals(result.sourceCommitSha, shaNext);
    assertEquals(result.pushed, true);
    assert(result.releaseCommitSha !== shaNext);

    // Remote must contain ONLY main, next, and refs/tags/preview-0.1.0-alpha.1 (no release branch, no v* tag).
    const remoteRefs = await runCommand('git', ['show-ref'], bareRemote);
    assertEquals(remoteRefs.code, 0);
    const refNames = remoteRefs.stdout
      .split(/\r?\n/)
      .map((line) => line.split(/\s+/)[1])
      .filter(Boolean)
      .sort();
    assertEquals(refNames, [
      'refs/heads/main',
      'refs/heads/next',
      'refs/tags/preview-0.1.0-alpha.1',
    ]);

    // Verify tag identity from a checkout of main (off-R!), exercising R1/R2/trusted parity.
    await runCommand('git', ['checkout', 'main'], workDir);
    const verified = await verifyPreviewTagIdentity(
      workDir,
      'refs/tags/preview-0.1.0-alpha.1',
      runCommand,
      {
        expectedCommitSha: result.releaseCommitSha,
        verifyTrustedWorkflow: true,
        trustedPaths: FIXTURE_TRUSTED_PATHS,
      },
    );
    assertEquals(verified.manifest.scope.includedPrs, ['#3023', '#3025']);
    assertEquals(verified.manifest.members.map((m) => m.name), [
      '@netscript/mcp',
      '@netscript/cli',
    ]);

    // Cutting alpha.2 automatically chains previousManifestSha256 to alpha.1 and verifies cleanly.
    const result2 = await cutPreviewRelease(
      {
        root: workDir,
        version: '0.1.0-alpha.2',
        stage: 'alpha',
        sourceCommitSha: shaNext,
        trustedWorkflowRevision: shaMain,
        dryRun: true,
        trustedPaths: FIXTURE_TRUSTED_PATHS,
      },
      { prepare: mockPrepare, runner: runCommand },
    );
    assertEquals(result2.pushed, false);
    const verified2 = await verifyPreviewTagIdentity(
      workDir,
      'refs/tags/preview-0.1.0-alpha.2',
      runCommand,
      { verifyTrustedWorkflow: true, trustedPaths: FIXTURE_TRUSTED_PATHS },
    );
    assertEquals(verified2.manifest.identity.previousManifestSha256, result.manifestSha256);
  } finally {
    await Deno.remove(workDir, { recursive: true });
    await Deno.remove(bareRemote, { recursive: true });
  }
});

Deno.test('cutPreviewRelease rejects candidate S not on origin/next and rejects workflow drift from main', async () => {
  const { bareRemote, workDir, shaMain } = await initPreviewFixtureRepo();
  try {
    const git = async (...args: string[]) => {
      const res = await runCommand('git', args, workDir);
      assertEquals(res.code, 0, res.stderr);
      return res.stdout.trim();
    };

    // Unmerged feature commit not reachable from origin/next must be refused.
    await git('checkout', '-b', 'feat/unmerged', shaMain);
    await Deno.writeTextFile(`${workDir}/packages/mcp/mod.ts`, 'export const mcp = 99;\n');
    await git('add', 'packages/mcp/mod.ts');
    await git('commit', '-m', 'feat: unmerged');
    const unmergedSha = await git('rev-parse', 'HEAD');
    await git('checkout', 'main');

    const neverPrepare = () => Promise.reject(new Error('prepare should never be called'));
    await assertRejects(
      () =>
        cutPreviewRelease(
          {
            root: workDir,
            version: '0.1.0-alpha.1',
            stage: 'alpha',
            sourceCommitSha: unmergedSha,
            trustedWorkflowRevision: shaMain,
            trustedPaths: FIXTURE_TRUSTED_PATHS,
          },
          { prepare: neverPrepare, runner: runCommand },
        ),
      Error,
      'not reachable from refs/remotes/origin/next',
    );

    // Commit on next that modifies a privileged preview workflow relative to main must be refused.
    await git('checkout', 'next');
    await Deno.writeTextFile(
      `${workDir}/.github/workflows/release-preview-publish.yml`,
      'name: drifted-publisher\n',
    );
    await git('add', '.github/workflows/release-preview-publish.yml');
    await git('commit', '-m', 'chore: drift workflow on next');
    const driftedSha = await git('rev-parse', 'HEAD');
    await git('push', 'origin', 'next');
    await git('checkout', 'main');

    await assertRejects(
      () =>
        cutPreviewRelease(
          {
            root: workDir,
            version: '0.1.0-alpha.1',
            stage: 'alpha',
            sourceCommitSha: driftedSha,
            trustedWorkflowRevision: shaMain,
            trustedPaths: FIXTURE_TRUSTED_PATHS,
          },
          { prepare: neverPrepare, runner: runCommand },
        ),
      Error,
      'drifted between candidate',
    );
  } finally {
    await Deno.remove(workDir, { recursive: true });
    await Deno.remove(bareRemote, { recursive: true });
  }
});

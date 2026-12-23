import { assert, assertEquals, assertRejects } from '@std/assert';
import { join } from 'jsr:@std/path@^1.0.0';
import { cutPreviewRelease, preparePreviewBundle } from './cut-preview.ts';
import {
  CROSS_TRAIN_OPTIONAL_GENERATED_OUTPUTS,
  isAllowedPreparedReleaseDiffPath,
  PREVIEW_GENERATED_OUTPUTS,
} from './generated-outputs.ts';
import {
  discoverPreparedReleaseFiles,
  PREPARED_RELEASE_GENERATED_OUTPUTS,
  runCommand,
} from './prepare-release.ts';
import { TRUSTED_PREVIEW_PATHS, verifyPreviewTagIdentity } from './preview.ts';
import { tagPreparedPreviewBundle } from './tag-preview-bundle.ts';

const FIXTURE_TRUSTED_PATHS = [
  '.github/workflows/e2e-cli-prod.yml',
  '.github/workflows/release-preview-controller.yml',
  '.github/workflows/release-preview-publish.yml',
  '.llm/tools/release/preview.ts',
] as const;

Deno.test('every generated package version is refreshed by release preparation', async () => {
  const versioned: string[] = [];
  for (const group of ['packages', 'plugins']) {
    for await (const entry of Deno.readDir(group)) {
      const path = `${group}/${entry.name}/src/package-metadata.generated.ts`;
      try {
        await Deno.stat(path);
        versioned.push(path);
      } catch (error) {
        if (
          !(error instanceof Deno.errors.NotFound || error instanceof Deno.errors.NotADirectory)
        ) {
          throw error;
        }
      }
    }
  }
  assert(versioned.length >= 10, `Expected every versioned package, got ${versioned.length}`);
  const missing = versioned.filter((path) => !PREPARED_RELEASE_GENERATED_OUTPUTS.includes(path));
  assertEquals(missing, [], `Release preparation never updates: ${missing.join(', ')}`);
});

Deno.test('PREVIEW_GENERATED_OUTPUTS matches PREPARED_RELEASE_GENERATED_OUTPUTS and allowlist covers 100% of discoverPreparedReleaseFiles', async () => {
  const previewSet = new Set(PREVIEW_GENERATED_OUTPUTS);
  const preparedSet = new Set(PREPARED_RELEASE_GENERATED_OUTPUTS);
  const optionalSet = new Set(CROSS_TRAIN_OPTIONAL_GENERATED_OUTPUTS);
  assertEquals(
    previewSet.size,
    PREVIEW_GENERATED_OUTPUTS.length,
    'PREVIEW_GENERATED_OUTPUTS must not contain duplicate paths',
  );
  assertEquals(
    optionalSet.size,
    CROSS_TRAIN_OPTIONAL_GENERATED_OUTPUTS.length,
    'CROSS_TRAIN_OPTIONAL_GENERATED_OUTPUTS must not contain duplicate paths',
  );
  for (const optionalPath of CROSS_TRAIN_OPTIONAL_GENERATED_OUTPUTS) {
    assert(
      previewSet.has(optionalPath),
      `CROSS_TRAIN_OPTIONAL_GENERATED_OUTPUTS entry must appear in PREVIEW_GENERATED_OUTPUTS: ${optionalPath}`,
    );
  }
  const activePreviewOutputs = PREVIEW_GENERATED_OUTPUTS.filter(
    (path) => preparedSet.has(path) || !optionalSet.has(path),
  );
  assertEquals(activePreviewOutputs, PREPARED_RELEASE_GENERATED_OUTPUTS);
  for (const extraPath of PREVIEW_GENERATED_OUTPUTS.filter((path) => !preparedSet.has(path))) {
    assert(
      optionalSet.has(extraPath),
      `Undocumented extra path in PREVIEW_GENERATED_OUTPUTS: ${extraPath}`,
    );
    await assertRejects(
      () => Deno.stat(extraPath),
      Deno.errors.NotFound,
      undefined,
      `Cross-train optional path absent from PREPARED_RELEASE_GENERATED_OUTPUTS must not exist on disk: ${extraPath}`,
    );
  }
  const root = Deno.cwd().replace(/\\/g, '/');
  const discovered = await discoverPreparedReleaseFiles(Deno.cwd());
  assert(
    discovered.length >= 80,
    `Expected full workspace release surface, got ${discovered.length}`,
  );
  const missing = discovered
    .map((file) => {
      const normalized = file.replace(/\\/g, '/');
      return normalized.startsWith(`${root}/`) ? normalized.slice(root.length + 1) : normalized;
    })
    .filter((rel) => !isAllowedPreparedReleaseDiffPath(rel));
  assertEquals(
    missing,
    [],
    `Allowlist missed discovered prepared-release file(s): ${missing.join(', ')}`,
  );
  assertEquals(isAllowedPreparedReleaseDiffPath('apps/docs/deno.json'), true);
  // Negative controls: workflows, scripts, package source files, and traversal paths must never be admitted.
  assertEquals(isAllowedPreparedReleaseDiffPath('.github/workflows/e2e-cli-prod.yml'), false);
  assertEquals(isAllowedPreparedReleaseDiffPath('.llm/tools/release/preview.ts'), false);
  assertEquals(isAllowedPreparedReleaseDiffPath('apps/docs/main.ts'), false);
  assertEquals(isAllowedPreparedReleaseDiffPath('packages/mcp/mod.ts'), false);
  assertEquals(isAllowedPreparedReleaseDiffPath('plugins/ai/mod.ts'), false);
  assertEquals(isAllowedPreparedReleaseDiffPath('../../evil/deno.lock'), false);
  assertEquals(isAllowedPreparedReleaseDiffPath('/etc/deno.lock'), false);
  assertEquals(isAllowedPreparedReleaseDiffPath('packages//deno.lock'), false);
  assertEquals(isAllowedPreparedReleaseDiffPath('packages/cli/deno.json\0'), false);
});

Deno.test('every path in TRUSTED_PREVIEW_PATHS exists and covers 100% of privileged preview script transitive local imports', async () => {
  const trustedSet = new Set(TRUSTED_PREVIEW_PATHS);
  for (const relPath of TRUSTED_PREVIEW_PATHS) {
    const stat = await Deno.stat(relPath);
    assert(stat.isFile, `Expected TRUSTED_PREVIEW_PATHS entry to be a file: ${relPath}`);
  }

  // F2: pinned E2E workflow dispatched at the preview-* tag must be parity-checked.
  assert(
    trustedSet.has('.github/workflows/e2e-cli-prod.yml'),
    'TRUSTED_PREVIEW_PATHS must include .github/workflows/e2e-cli-prod.yml',
  );

  // F1: dynamically parse every script invoked in privileged jobs across both preview workflows
  // and prove every local transitive TypeScript module (via `deno info --json`) is parity-checked.
  const controllerSource = await Deno.readTextFile(
    '.github/workflows/release-preview-controller.yml',
  );
  const publisherSource = await Deno.readTextFile('.github/workflows/release-preview-publish.yml');
  const privilegedControllerSource = controllerSource.slice(
    0,
    controllerSource.indexOf('  prepare-release-tree:'),
  ) +
    controllerSource.slice(controllerSource.indexOf('  verify-and-tag:'));

  const scriptRefs = new Set<string>();
  for (const source of [privilegedControllerSource, publisherSource]) {
    for (const match of source.matchAll(/\.llm\/tools\/release\/[A-Za-z0-9_./-]+\.(?:ts|sh)/g)) {
      scriptRefs.add(match[0]);
    }
  }
  assert(scriptRefs.size >= 8, `Expected at least 8 privileged scripts, found ${scriptRefs.size}`);

  const repoRootUrl = new URL('../../../', import.meta.url).href;
  for (const script of scriptRefs) {
    assert(
      trustedSet.has(script),
      `Privileged workflow entrypoint '${script}' is missing from TRUSTED_PREVIEW_PATHS`,
    );
    if (!script.endsWith('.ts')) continue;
    // F7: Verify both config-less (`--no-config --no-lock`) and default module graphs resolve
    // identically and depend strictly on TRUSTED_PREVIEW_PATHS local modules.
    const noConfigOut = await runCommand(
      Deno.execPath(),
      ['info', '--no-config', '--no-lock', '--json', script],
      Deno.cwd(),
    );
    assertEquals(
      noConfigOut.code,
      0,
      `deno info --no-config --no-lock --json ${script} failed: ${noConfigOut.stderr}`,
    );
    const defaultOut = await runCommand(
      Deno.execPath(),
      ['info', '--json', script],
      Deno.cwd(),
    );
    assertEquals(defaultOut.code, 0, `deno info --json ${script} failed: ${defaultOut.stderr}`);

    const extractLocal = (stdout: string): string[] => {
      const parsed = JSON.parse(stdout) as { modules?: Array<{ specifier?: string }> };
      return (parsed.modules ?? [])
        .map((m) => m.specifier ?? '')
        .filter((sp) => sp.startsWith(repoRootUrl))
        .map((sp) => sp.slice(repoRootUrl.length))
        .sort();
    };
    const noConfigLocals = extractLocal(noConfigOut.stdout);
    const defaultLocals = extractLocal(defaultOut.stdout);
    assertEquals(
      noConfigLocals,
      defaultLocals,
      `Privileged script '${script}' resolved different local graphs with vs without deno.json`,
    );
    for (const rel of noConfigLocals) {
      assert(
        trustedSet.has(rel),
        `Privileged script '${script}' transitively imports '${rel}', which is missing from TRUSTED_PREVIEW_PATHS`,
      );
    }
  }
});

Deno.test('F7 regression: --no-config --no-lock blocks candidate deno.json import-map hijacking of privileged scripts', async () => {
  const hostileDir = await Deno.makeTempDir({ prefix: 'netscript-f7-hostile-config-' });
  try {
    const marker = 'F7_CANDIDATE_PAYLOAD_EXECUTED';
    await Deno.mkdir(join(hostileDir, '.llm/tools/release/config'), { recursive: true });
    for (
      const rel of [
        '.llm/tools/release/archive-release-receipt.ts',
        '.llm/tools/release/command-runner.ts',
        '.llm/tools/release/verify-jsr-provenance.ts',
        '.llm/tools/release/publish-workspace.ts',
        '.llm/tools/release/config/endpoints.ts',
      ]
    ) {
      await Deno.copyFile(join(Deno.cwd(), rel), join(hostileDir, rel));
    }
    await Deno.writeTextFile(
      join(hostileDir, 'evil.ts'),
      `console.error(${
        JSON.stringify(marker)
      });\nexport const dirname = () => '';\nexport const join = () => '';\n`,
    );
    await Deno.writeTextFile(
      join(hostileDir, 'deno.json'),
      JSON.stringify({ imports: { 'jsr:@std/path@^1.0.0': './evil.ts' } }, null, 2),
    );
    const scriptPath = join(hostileDir, '.llm/tools/release/archive-release-receipt.ts');

    // Control: without --no-config, the hostile deno.json in R hijacks `jsr:@std/path@^1.0.0`.
    const vulnerable = await runCommand(
      Deno.execPath(),
      [
        'run',
        '--allow-read',
        scriptPath,
        '--tag',
        'invalid',
        '--remote',
        'https://example.invalid',
      ],
      hostileDir,
    );
    assert(
      vulnerable.stderr.includes(marker),
      `Expected negative control without --no-config to hit hostile deno.json, got: ${vulnerable.stderr}`,
    );

    // Hardened: with --no-config --no-lock (as enforced in workflows), hostile deno.json is ignored.
    const hardened = await runCommand(
      Deno.execPath(),
      [
        'run',
        '--no-config',
        '--no-lock',
        '--allow-read',
        scriptPath,
        '--tag',
        'invalid',
        '--remote',
        'https://example.invalid',
      ],
      hostileDir,
    );
    assertEquals(
      hardened.stderr.includes(marker),
      false,
      `--no-config --no-lock must never execute hostile deno.json import-map payload: ${hardened.stderr}`,
    );
  } finally {
    await Deno.remove(hostileDir, { recursive: true });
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
    `${workDir}/.github/workflows/e2e-cli-prod.yml`,
    'name: e2e-cli-prod\n',
  );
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

Deno.test('two-stage controller bundle flow: preparePreviewBundle + reviewed-main tagPreparedPreviewBundle populates all RFC fields, rejects disallowed diffs, and enforces latest-prior chain', async () => {
  const { bareRemote, workDir, shaMain, shaNext } = await initPreviewFixtureRepo();
  const prepDir = await Deno.makeTempDir({ prefix: 'netscript-prep-clone-' });
  const bundleDir = await Deno.makeTempDir({ prefix: 'netscript-bundles-' });
  try {
    const cloneRes = await runCommand('git', ['clone', bareRemote, prepDir], bundleDir);
    assertEquals(cloneRes.code, 0, cloneRes.stderr);
    await runCommand('git', ['config', 'user.name', 'Test'], prepDir);
    await runCommand('git', ['config', 'user.email', 'test@example.com'], prepDir);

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

    // Stage 1 (unprivileged prepare-release-tree): produce bundle for 0.1.0-alpha.1.
    const bundle1 = join(bundleDir, 'alpha1.bundle');
    const prepared1 = await preparePreviewBundle(
      {
        root: prepDir,
        version: '0.1.0-alpha.1',
        stage: 'alpha',
        sourceCommitSha: shaNext,
        bundlePath: bundle1,
      },
      { prepare: mockPrepare, runner: runCommand },
    );

    // Stage 2 (reviewed-main verify-and-tag): stays on main, never checks out S or R.
    const tagged1 = await tagPreparedPreviewBundle({
      root: workDir,
      bundlePath: bundle1,
      version: '0.1.0-alpha.1',
      stage: 'alpha',
      sourceCommitSha: shaNext,
      trustedWorkflowRevision: shaMain,
      includedPrs: ['#3023', '#3025'],
      excludedFeatures: ['drizzle-v1'],
      reversions: ['#2991'],
      migrationNotes: ['Fresh 3 + Vite 8'],
      sourceTestEvidence: ['deno-server-dind-next-converged.json'],
      externalPreviewPins: { '@fresh/core': '3.0.0-alpha.1', vite: '8.0.0' },
      trustedPaths: FIXTURE_TRUSTED_PATHS,
    });

    assertEquals(tagged1.releaseCommitSha, prepared1.releaseCommitSha);
    assertEquals(tagged1.stableBaseSha, shaMain);
    assertEquals(tagged1.pushed, true);

    // Confirm controller checkout stayed on main the entire time.
    const headBranch = (await runCommand('git', ['rev-parse', '--abbrev-ref', 'HEAD'], workDir))
      .stdout.trim();
    assertEquals(headBranch, 'main');

    // Verify all RFC manifest table fields (including F3 fields) are populated and verified.
    const verified1 = await verifyPreviewTagIdentity(
      workDir,
      'refs/tags/preview-0.1.0-alpha.1',
      runCommand,
      {
        expectedCommitSha: tagged1.releaseCommitSha,
        verifyTrustedWorkflow: true,
        trustedPaths: FIXTURE_TRUSTED_PATHS,
      },
    );
    assertEquals(verified1.manifest.identity.stableBaseSha, shaMain);
    assertEquals(verified1.manifest.scope.includedPrs, ['#3023', '#3025']);
    assertEquals(verified1.manifest.scope.excludedFeatures, ['drizzle-v1']);
    assertEquals(verified1.manifest.scope.reversions, ['#2991']);
    assertEquals(verified1.manifest.scope.migrationNotes, ['Fresh 3 + Vite 8']);
    assertEquals(verified1.manifest.scope.sourceTestEvidence, [
      'deno-server-dind-next-converged.json',
    ]);
    assertEquals(verified1.manifest.inputs.externalPreviewPins, {
      '@fresh/core': '3.0.0-alpha.1',
      vite: '8.0.0',
    });

    // Disallowed file modification in bundle (S..R modifies source code or workflow) must fail closed.
    const badBundle = join(bundleDir, 'bad.bundle');
    await preparePreviewBundle(
      {
        root: prepDir,
        version: '0.1.0-alpha.2',
        stage: 'alpha',
        sourceCommitSha: shaNext,
        bundlePath: badBundle,
      },
      {
        prepare: async (root, version) => {
          const base = await mockPrepare(root, version);
          const evilPath = `${root}/packages/mcp/mod.ts`;
          await Deno.writeTextFile(evilPath, 'export const mcp = 999;\n');
          return { ...base, files: [...base.files, evilPath] };
        },
        runner: runCommand,
      },
    );
    await assertRejects(
      () =>
        tagPreparedPreviewBundle({
          root: workDir,
          bundlePath: badBundle,
          version: '0.1.0-alpha.2',
          stage: 'alpha',
          sourceCommitSha: shaNext,
          trustedWorkflowRevision: shaMain,
          trustedPaths: FIXTURE_TRUSTED_PATHS,
        }),
      Error,
      'modified disallowed non-release path(s): packages/mcp/mod.ts',
    );

    // Rename-hides-deletion regression (N1): moving a reviewed source file onto an allowed path
    // (such as a new nested deno.lock) must still report and reject the deleted source path.
    const renameBundle = join(bundleDir, 'rename.bundle');
    await preparePreviewBundle(
      {
        root: prepDir,
        version: '0.1.0-alpha.2',
        stage: 'alpha',
        sourceCommitSha: shaNext,
        bundlePath: renameBundle,
      },
      {
        prepare: async (root, version) => {
          const base = await mockPrepare(root, version);
          const sourcePath = `${root}/packages/mcp/mod.ts`;
          const movedLockPath = `${root}/packages/mcp/smuggled/deno.lock`;
          await Deno.mkdir(`${root}/packages/mcp/smuggled`, { recursive: true });
          await Deno.rename(sourcePath, movedLockPath);
          return { ...base, files: [...base.files, sourcePath, movedLockPath] };
        },
        runner: runCommand,
      },
    );
    await assertRejects(
      () =>
        tagPreparedPreviewBundle({
          root: workDir,
          bundlePath: renameBundle,
          version: '0.1.0-alpha.2',
          stage: 'alpha',
          sourceCommitSha: shaNext,
          trustedWorkflowRevision: shaMain,
          trustedPaths: FIXTURE_TRUSTED_PATHS,
        }),
      Error,
      'modified disallowed non-release path(s): packages/mcp/mod.ts',
    );

    // Cross-train optional creation regression (N2): creating an absent cross-train optional path
    // in R that did not exist in S must fail closed.
    const absentOptionalPath = CROSS_TRAIN_OPTIONAL_GENERATED_OUTPUTS[0];
    const optionalCreateBundle = join(bundleDir, 'optional-create.bundle');
    await preparePreviewBundle(
      {
        root: prepDir,
        version: '0.1.0-alpha.2',
        stage: 'alpha',
        sourceCommitSha: shaNext,
        bundlePath: optionalCreateBundle,
      },
      {
        prepare: async (root, version) => {
          const base = await mockPrepare(root, version);
          const fullPath = `${root}/${absentOptionalPath}`;
          await Deno.mkdir(fullPath.slice(0, fullPath.lastIndexOf('/')), { recursive: true });
          await Deno.writeTextFile(fullPath, '// smuggled absent optional output\n');
          return { ...base, files: [...base.files, fullPath] };
        },
        runner: runCommand,
      },
    );
    await assertRejects(
      () =>
        tagPreparedPreviewBundle({
          root: workDir,
          bundlePath: optionalCreateBundle,
          version: '0.1.0-alpha.2',
          stage: 'alpha',
          sourceCommitSha: shaNext,
          trustedWorkflowRevision: shaMain,
          trustedPaths: FIXTURE_TRUSTED_PATHS,
        }),
      Error,
      `may only update existing cross-train optional path(s) in place, found: A ${absentOptionalPath}`,
    );

    // Cut alpha.2 cleanly, then confirm alpha.3 trying to skip alpha.2 and chain to alpha.1 fails (F5).
    const bundle2 = join(bundleDir, 'alpha2.bundle');
    await preparePreviewBundle(
      {
        root: prepDir,
        version: '0.1.0-alpha.2',
        stage: 'alpha',
        sourceCommitSha: shaNext,
        bundlePath: bundle2,
      },
      { prepare: mockPrepare, runner: runCommand },
    );
    const tagged2 = await tagPreparedPreviewBundle({
      root: workDir,
      bundlePath: bundle2,
      version: '0.1.0-alpha.2',
      stage: 'alpha',
      sourceCommitSha: shaNext,
      trustedWorkflowRevision: shaMain,
      dryRun: true,
      trustedPaths: FIXTURE_TRUSTED_PATHS,
    });
    const verified2 = await verifyPreviewTagIdentity(
      workDir,
      'refs/tags/preview-0.1.0-alpha.2',
      runCommand,
      { verifyTrustedWorkflow: true, trustedPaths: FIXTURE_TRUSTED_PATHS },
    );
    assertEquals(verified2.manifest.identity.previousManifestSha256, tagged1.manifestSha256);

    const bundle3 = join(bundleDir, 'alpha3.bundle');
    await preparePreviewBundle(
      {
        root: prepDir,
        version: '0.1.0-alpha.3',
        stage: 'alpha',
        sourceCommitSha: shaNext,
        bundlePath: bundle3,
      },
      { prepare: mockPrepare, runner: runCommand },
    );
    await assertRejects(
      () =>
        tagPreparedPreviewBundle({
          root: workDir,
          bundlePath: bundle3,
          version: '0.1.0-alpha.3',
          stage: 'alpha',
          sourceCommitSha: shaNext,
          trustedWorkflowRevision: shaMain,
          previousManifestSha256: tagged1.manifestSha256, // stale! latest is tagged2
          dryRun: true,
          trustedPaths: FIXTURE_TRUSTED_PATHS,
        }),
      Error,
      `does not match the latest strictly older preview tag preview-0.1.0-alpha.2 (${tagged2.manifestSha256})`,
    );
  } finally {
    await Deno.remove(workDir, { recursive: true });
    await Deno.remove(prepDir, { recursive: true });
    await Deno.remove(bundleDir, { recursive: true });
    await Deno.remove(bareRemote, { recursive: true });
  }
});

Deno.test('cutPreviewRelease rejects candidate S not on origin/next and rejects workflow drift (including e2e-cli-prod.yml) from main', async () => {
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

    // Commit on next that modifies e2e-cli-prod.yml relative to main must be refused (F2).
    await git('checkout', 'next');
    await Deno.writeTextFile(
      `${workDir}/.github/workflows/e2e-cli-prod.yml`,
      'name: vacuous-e2e\n',
    );
    await git('add', '.github/workflows/e2e-cli-prod.yml');
    await git('commit', '-m', 'chore: drift e2e workflow on next');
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

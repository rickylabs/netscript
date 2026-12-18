import { assert, assertEquals, assertRejects } from '@std/assert';
import { compare, parse } from 'jsr:@std/semver@^1.0.8';
import {
  buildPreviewTagManifest,
  computeTopologicalPublishOrder,
  derivePreviewVersion,
  formatPreviewTag,
  formatPreviewVersion,
  parsePreviewTagVersion,
  verifyPreviewTagIdentity,
} from './preview.ts';
import { runCommand } from './prepare-release.ts';

Deno.test('preview allocator allocates alpha, beta, rc, and rc-canary with strict SemVer ordering and preview-* tags', async () => {
  const members = [
    { path: 'packages/mcp', name: '@netscript/mcp' },
    { path: 'packages/cli', name: '@netscript/cli' },
  ];

  const alpha1 = await derivePreviewVersion('.', { targetCore: '0.1.0', stage: 'alpha' }, {
    discoverMembers: () => Promise.resolve(members),
    readRegistryVersions: () => Promise.resolve(['0.0.11', '0.0.12-canary.7']),
    listPreviewTags: () => Promise.resolve([]),
  });
  assertEquals(alpha1, { version: '0.1.0-alpha.1', tag: 'preview-0.1.0-alpha.1' });

  // Respects both JSR versions (including yanked) and existing preview-* tags across all members.
  const alpha3 = await derivePreviewVersion('.', { targetCore: '0.1.0', stage: 'alpha' }, {
    discoverMembers: () => Promise.resolve(members),
    readRegistryVersions: (name) =>
      Promise.resolve(name === '@netscript/mcp' ? ['0.1.0-alpha.1'] : ['0.1.0-alpha.2']),
    listPreviewTags: () => Promise.resolve(['preview-0.1.0-alpha.1']),
  });
  assertEquals(alpha3, { version: '0.1.0-alpha.3', tag: 'preview-0.1.0-alpha.3' });

  const beta1 = await derivePreviewVersion('.', { targetCore: '0.1.0', stage: 'beta' }, {
    discoverMembers: () => Promise.resolve(members),
    readRegistryVersions: () => Promise.resolve(['0.1.0-alpha.3']),
    listPreviewTags: () => Promise.resolve(['preview-0.1.0-alpha.3']),
  });
  assertEquals(beta1, { version: '0.1.0-beta.1', tag: 'preview-0.1.0-beta.1' });

  const rc1 = await derivePreviewVersion('.', { targetCore: '0.1.0', stage: 'rc' }, {
    discoverMembers: () => Promise.resolve(members),
    readRegistryVersions: () => Promise.resolve(['0.1.0-beta.2']),
    listPreviewTags: () => Promise.resolve([]),
  });
  assertEquals(rc1, { version: '0.1.0-rc.1', tag: 'preview-0.1.0-rc.1' });

  const rc1Canary1 = await derivePreviewVersion(
    '.',
    { targetCore: '0.1.0', stage: 'rc-canary', rcBaseOrdinal: 1 },
    {
      discoverMembers: () => Promise.resolve(members),
      readRegistryVersions: () => Promise.resolve(['0.1.0-rc.1']),
      listPreviewTags: () => Promise.resolve(['preview-0.1.0-rc.1']),
    },
  );
  assertEquals(rc1Canary1, {
    version: '0.1.0-rc.1.canary.1',
    tag: 'preview-0.1.0-rc.1.canary.1',
  });

  const rc2 = await derivePreviewVersion('.', { targetCore: '0.1.0', stage: 'rc' }, {
    discoverMembers: () => Promise.resolve(members),
    readRegistryVersions: () => Promise.resolve(['0.1.0-rc.1', '0.1.0-rc.1.canary.1']),
    listPreviewTags: () => Promise.resolve(['preview-0.1.0-rc.1.canary.1']),
  });
  assertEquals(rc2, { version: '0.1.0-rc.2', tag: 'preview-0.1.0-rc.2' });

  // Verify strict SemVer 2.0.0 monotonicity across the entire RFC 0025 ladder.
  const ladder = [
    alpha1.version,
    alpha3.version,
    beta1.version,
    rc1.version,
    rc1Canary1.version,
    rc2.version,
    '0.1.0',
  ];
  for (let i = 0; i < ladder.length - 1; i++) {
    assert(
      compare(parse(ladder[i]), parse(ladder[i + 1])) < 0,
      `Expected ${ladder[i]} < ${ladder[i + 1]}`,
    );
  }
});

Deno.test('preview tag parser rejects v* tags and non-prerelease tags fail-closed', async () => {
  assertEquals(parsePreviewTagVersion('refs/tags/preview-0.1.0-alpha.1'), '0.1.0-alpha.1');
  assertEquals(parsePreviewTagVersion('preview-0.1.0-rc.1.canary.2'), '0.1.0-rc.1.canary.2');
  assertEquals(formatPreviewTag('0.1.0-alpha.1'), 'preview-0.1.0-alpha.1');
  assertEquals(formatPreviewVersion({ targetCore: '0.1.0', stage: 'alpha' }, 1), '0.1.0-alpha.1');

  await assertRejects(
    () => Promise.resolve().then(() => parsePreviewTagVersion('v0.1.0-alpha.1')),
    Error,
    'never v*',
  );
  await assertRejects(
    () => Promise.resolve().then(() => parsePreviewTagVersion('preview-0.1.0')),
    Error,
    'prerelease suffix',
  );
  await assertRejects(
    () =>
      derivePreviewVersion('.', { targetCore: '0.1.0', stage: 'rc-canary' }, {
        discoverMembers: () => Promise.resolve([{ path: 'packages/cli', name: '@netscript/cli' }]),
        readRegistryVersions: () => Promise.resolve([]),
        listPreviewTags: () => Promise.resolve([]),
      }),
    Error,
    'rcBaseOrdinal',
  );
});

Deno.test('topological publish order computes acyclic graph with @netscript/mcp strictly before @netscript/cli', async () => {
  const ordered = await computeTopologicalPublishOrder(Deno.cwd());
  const indexByName = new Map(ordered.map((entry, idx) => [entry.member.name, idx]));
  const mcpIndex = indexByName.get('@netscript/mcp');
  const cliIndex = indexByName.get('@netscript/cli');
  assert(mcpIndex !== undefined, 'Expected @netscript/mcp in publish set');
  assert(cliIndex !== undefined, 'Expected @netscript/cli in publish set');
  assert(
    mcpIndex < cliIndex,
    `Expected @netscript/mcp (${mcpIndex}) strictly before @netscript/cli (${cliIndex})`,
  );
});

Deno.test('verifyPreviewTagIdentity dereferences annotated preview-* tag ^{commit} to R and verifies sole parent S, tree, and manifest', async () => {
  const repoDir = await Deno.makeTempDir({ prefix: 'netscript-preview-tag-' });
  try {
    const git = async (...args: string[]) => {
      const res = await runCommand('git', args, repoDir);
      assertEquals(res.code, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
      return res.stdout.trim();
    };

    await git('init', '-b', 'next');
    await git('config', 'user.name', 'Test');
    await git('config', 'user.email', 'test@example.com');

    await Deno.mkdir(`${repoDir}/packages/mcp`, { recursive: true });
    await Deno.mkdir(`${repoDir}/packages/cli`, { recursive: true });
    await Deno.mkdir(`${repoDir}/plugins`, { recursive: true });
    await Deno.writeTextFile(
      `${repoDir}/deno.json`,
      JSON.stringify({ version: '0.0.11', workspace: ['packages/*'] }, null, 2),
    );
    await Deno.writeTextFile(
      `${repoDir}/packages/mcp/deno.json`,
      JSON.stringify({ name: '@netscript/mcp', version: '0.0.11', exports: './mod.ts' }, null, 2),
    );
    await Deno.writeTextFile(`${repoDir}/packages/mcp/mod.ts`, 'export const mcp = 1;\n');
    await Deno.writeTextFile(
      `${repoDir}/packages/cli/deno.json`,
      JSON.stringify({ name: '@netscript/cli', version: '0.0.11', exports: './mod.ts' }, null, 2),
    );
    await Deno.writeTextFile(
      `${repoDir}/packages/cli/mod.ts`,
      "import { mcp } from '@netscript/mcp';\nexport const cli = mcp;\n",
    );
    await git('add', '-A');
    await git('commit', '-m', 'chore: candidate S on next');
    const shaS = await git('rev-parse', 'HEAD');

    // Detached release commit R with sole parent S.
    await git('checkout', '--detach', shaS);
    await Deno.writeTextFile(
      `${repoDir}/deno.json`,
      JSON.stringify({ version: '0.1.0-alpha.1', workspace: ['packages/*'] }, null, 2),
    );
    await Deno.writeTextFile(
      `${repoDir}/packages/mcp/deno.json`,
      JSON.stringify(
        { name: '@netscript/mcp', version: '0.1.0-alpha.1', exports: './mod.ts' },
        null,
        2,
      ),
    );
    await Deno.writeTextFile(
      `${repoDir}/packages/cli/deno.json`,
      JSON.stringify(
        { name: '@netscript/cli', version: '0.1.0-alpha.1', exports: './mod.ts' },
        null,
        2,
      ),
    );
    await git('add', '-A');
    await git('commit', '-m', 'chore(release): preview 0.1.0-alpha.1');
    const shaR = await git('rev-parse', 'HEAD');
    const treeR = await git('rev-parse', 'HEAD^{tree}');

    const { manifestJson, manifestSha256 } = await buildPreviewTagManifest({
      root: repoDir,
      version: '0.1.0-alpha.1',
      stage: 'alpha',
      sourceCommitSha: shaS,
      releaseCommitSha: shaR,
      releaseTreeSha: treeR,
      trustedWorkflowRevision: shaS,
      denoVersion: '2.9.8',
    });

    await git('tag', '-a', 'preview-0.1.0-alpha.1', '-m', manifestJson, shaR);
    const verified = await verifyPreviewTagIdentity(repoDir, 'refs/tags/preview-0.1.0-alpha.1');
    assertEquals(verified.version, '0.1.0-alpha.1');
    assertEquals(verified.dereferencedCommitSha, shaR);
    assertEquals(verified.parentCommitSha, shaS);
    assertEquals(verified.treeSha, treeR);
    assert(
      verified.tagObjectSha !== shaR,
      'Annotated tag object SHA must differ from dereferenced commit R',
    );
    assertEquals(verified.manifestSha256, manifestSha256);
    assertEquals(verified.manifest.members.map((m) => m.name), [
      '@netscript/mcp',
      '@netscript/cli',
    ]);
    for (const member of verified.manifest.members) {
      assert(/^[0-9a-f]{64}$/.test(member.stagedInputDigestSha256));
    }

    // Budget reservation check inside allocator must fail closed before returning a version.
    await assertRejects(
      () =>
        derivePreviewVersion(
          repoDir,
          { targetCore: '0.1.0', stage: 'alpha', reserveAttempts: 46, jsrApiToken: 'token' },
          {
            discoverMembers: () =>
              Promise.resolve([{ path: 'packages/cli', name: '@netscript/cli' }]),
            readRegistryVersions: () => Promise.resolve([]),
            listPreviewTags: () => Promise.resolve([]),
            checkBudget: () => Promise.reject(new Error('Preview refused before version minting')),
          },
        ),
      Error,
      'Preview refused before version minting',
    );

    // Lightweight (non-annotated) tag must be rejected fail-closed.
    await git('tag', 'preview-0.1.0-alpha.2', shaR);
    await assertRejects(
      () => verifyPreviewTagIdentity(repoDir, 'refs/tags/preview-0.1.0-alpha.2'),
      Error,
      'must be an annotated tag',
    );

    // R1: Topological order and R2: stagedInputDigestSha256 are verified against R's committed
    // git tree even when HEAD is checked out off-R (e.g. on S / main).
    await git('checkout', 'next');
    const verifiedOffR = await verifyPreviewTagIdentity(
      repoDir,
      'refs/tags/preview-0.1.0-alpha.1',
    );
    assertEquals(verifiedOffR.dereferencedCommitSha, shaR);

    // Reversed member order (CLI before MCP) must fail closed even when HEAD !== R (R1).
    const parsedManifest = JSON.parse(manifestJson) as Record<string, unknown>;
    const membersArr = (parsedManifest.members as Array<Record<string, unknown>>)
      .slice()
      .reverse()
      .map((m, idx) => ({ ...m, publishOrderIndex: idx }));
    const reversedJson = `${JSON.stringify({ ...parsedManifest, members: membersArr }, null, 2)}\n`;
    await git('tag', '-a', 'preview-0.1.0-alpha.3', '-m', reversedJson, shaR);
    await assertRejects(
      () => verifyPreviewTagIdentity(repoDir, 'refs/tags/preview-0.1.0-alpha.3'),
      Error,
      'version mismatch',
    );
    const reversedSameVersion = `${
      JSON.stringify(
        {
          ...parsedManifest,
          identity: {
            ...(parsedManifest.identity as Record<string, unknown>),
            version: '0.1.0-alpha.4',
            tag: 'preview-0.1.0-alpha.4',
          },
          members: membersArr.map((m) => ({ ...m, version: '0.1.0-alpha.4' })),
        },
        null,
        2,
      )
    }\n`;
    await git('tag', '-a', 'preview-0.1.0-alpha.4', '-m', reversedSameVersion, shaR);
    await assertRejects(
      () => verifyPreviewTagIdentity(repoDir, 'refs/tags/preview-0.1.0-alpha.4'),
      Error,
      'member order mismatch',
    );

    // Tampered stagedInputDigestSha256 must fail closed against R's committed git tree (R2).
    const tamperedDigest = `${
      JSON.stringify(
        {
          ...parsedManifest,
          identity: {
            ...(parsedManifest.identity as Record<string, unknown>),
            version: '0.1.0-alpha.5',
            tag: 'preview-0.1.0-alpha.5',
          },
          members: (parsedManifest.members as Array<Record<string, unknown>>).map((m, idx) => ({
            ...m,
            version: '0.1.0-alpha.5',
            stagedInputDigestSha256: idx === 0 ? '0'.repeat(64) : m.stagedInputDigestSha256,
          })),
        },
        null,
        2,
      )
    }\n`;
    await git('tag', '-a', 'preview-0.1.0-alpha.5', '-m', tamperedDigest, shaR);
    await assertRejects(
      () => verifyPreviewTagIdentity(repoDir, 'refs/tags/preview-0.1.0-alpha.5'),
      Error,
      'stagedInputDigestSha256 mismatch',
    );

    // Bogus previousManifestSha256 must fail closed against existing preview-* tag chain (R3).
    const bogusPrev = `${
      JSON.stringify(
        {
          ...parsedManifest,
          identity: {
            ...(parsedManifest.identity as Record<string, unknown>),
            version: '0.1.0-alpha.6',
            tag: 'preview-0.1.0-alpha.6',
            previousManifestSha256: 'e'.repeat(64),
          },
          members: (parsedManifest.members as Array<Record<string, unknown>>).map((m) => ({
            ...m,
            version: '0.1.0-alpha.6',
          })),
        },
        null,
        2,
      )
    }\n`;
    await git('tag', '-a', 'preview-0.1.0-alpha.6', '-m', bogusPrev, shaR);
    await assertRejects(
      () => verifyPreviewTagIdentity(repoDir, 'refs/tags/preview-0.1.0-alpha.6'),
      Error,
      'previousManifestSha256',
    );

    // Stage/version inconsistency must fail closed at build time (L4).
    await assertRejects(
      () =>
        buildPreviewTagManifest({
          root: repoDir,
          version: '0.1.0-rc.1',
          stage: 'alpha',
          sourceCommitSha: shaS,
          releaseCommitSha: shaR,
          releaseTreeSha: treeR,
          trustedWorkflowRevision: shaS,
          denoVersion: '2.9.8',
        }),
      Error,
      "Preview stage 'alpha' is inconsistent with version '0.1.0-rc.1'",
    );

    // Passing reserveAttempts without jsrApiToken must fail closed instead of being ignored (R5).
    await assertRejects(
      () =>
        derivePreviewVersion(
          repoDir,
          { targetCore: '0.1.0', stage: 'alpha', reserveAttempts: 47 },
          {
            discoverMembers: () =>
              Promise.resolve([{ path: 'packages/cli', name: '@netscript/cli' }]),
            readRegistryVersions: () => Promise.resolve([]),
            listPreviewTags: () => Promise.resolve([]),
          },
        ),
      Error,
      'requires a JSR rolling-quota check with JSR_API_TOKEN',
    );

    // CLI guard: combining --skip-budget-check with --reserve-attempts must fail closed (F6).
    const cliConflict = await runCommand(
      Deno.execPath(),
      [
        'run',
        '--allow-read',
        '--allow-run=git',
        '.llm/tools/release/preview.ts',
        'allocate',
        '--target',
        '0.1.0',
        '--stage',
        'alpha',
        '--reserve-attempts',
        '47',
        '--skip-budget-check',
        '--root',
        repoDir,
      ],
      Deno.cwd(),
    );
    assert(cliConflict.code !== 0, 'Expected CLI conflict guard to exit non-zero');
    assert(
      cliConflict.stderr.includes('--skip-budget-check cannot be combined with --reserve-attempts'),
      `Unexpected stderr: ${cliConflict.stderr}`,
    );

    // A commit R reachable from refs/heads/next (not detached) must be rejected fail-closed.
    await git('checkout', '--detach', shaR);
    await git('branch', '-f', 'next', shaR);
    await assertRejects(
      () => verifyPreviewTagIdentity(repoDir, 'refs/tags/preview-0.1.0-alpha.1'),
      Error,
      'must be detached off refs/heads/next',
    );
  } finally {
    await Deno.remove(repoDir, { recursive: true });
  }
});

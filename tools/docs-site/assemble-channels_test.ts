import { assertEquals, assertRejects, assertStringIncludes, assertThrows } from '@std/assert';
import { dirname, join } from '@std/path';
import { assembleChannels, assertSafeOutputDir, selectChannelPlan } from './assemble-channels.ts';
import { resolveChannelFromTags } from './channels.ts';

Deno.test('selectChannelPlan labels stable honestly as main when stable tag predates switcher', () => {
  const resolved = resolveChannelFromTags(
    ['v0.0.1-beta.11', 'v0.0.11', 'v0.0.12-canary.6'],
    '0.0.11',
  );
  const plan = selectChannelPlan({
    resolved,
    mainRef: 'origin/main',
    stableTagSupportsSwitcher: false,
    hasNextRef: true,
    nextRef: 'origin/next',
    nextRefSupportsSwitcher: false,
  });

  assertEquals(plan.builds.map((b) => [b.channel, b.ref, b.label, b.mountPath]), [
    ['stable', 'origin/main', 'main', '/netscript/'],
    ['canary', 'origin/main', 'v0.0.12-canary.6', '/netscript/canary/'],
  ]);
  assertEquals(plan.manifest.channels.map((c) => [c.id, c.version]), [
    ['stable', 'main'],
    ['canary', 'v0.0.12-canary.6'],
  ]);
});

Deno.test('selectChannelPlan builds all 3 channels when stable tag and next branch carry switcher', () => {
  const resolved = resolveChannelFromTags(
    ['v0.0.1-beta.11', 'v0.0.11', 'v0.0.12', 'v0.0.13-canary.1', 'v0.1.0-alpha.1'],
    '0.0.12',
  );
  const plan = selectChannelPlan({
    resolved,
    mainRef: 'origin/main',
    stableTagSupportsSwitcher: true,
    hasNextRef: true,
    nextRef: 'origin/next',
    nextRefSupportsSwitcher: true,
  });

  assertEquals(plan.builds.map((b) => [b.channel, b.ref, b.label, b.mountPath]), [
    ['stable', 'v0.0.12', 'v0.0.12', '/netscript/'],
    ['canary', 'origin/main', 'v0.0.13-canary.1', '/netscript/canary/'],
    ['next', 'origin/next', 'v0.1.0-alpha.1', '/netscript/next/'],
  ]);
  assertEquals(plan.manifest.channels.map((c) => [c.id, c.version, c.mountPath]), [
    ['stable', 'v0.0.12', '/netscript/'],
    ['canary', 'v0.0.13-canary.1', '/netscript/canary/'],
    ['next', 'v0.1.0-alpha.1', '/netscript/next/'],
  ]);
});

Deno.test('selectChannelPlan labels next with the latest RFC 0025 preview-* tag', () => {
  const resolved = resolveChannelFromTags(
    ['v0.0.11', 'v0.0.12-canary.7', 'preview-0.1.0-alpha.1', 'preview-0.1.0-alpha.2'],
    '0.0.11',
  );
  const plan = selectChannelPlan({
    resolved,
    mainRef: 'origin/main',
    stableTagSupportsSwitcher: true,
    hasNextRef: true,
    nextRef: 'origin/next',
    nextRefSupportsSwitcher: true,
  });
  assertEquals(plan.builds.map((b) => [b.channel, b.ref, b.label]), [
    ['stable', 'v0.0.11', 'v0.0.11'],
    ['canary', 'origin/main', 'v0.0.12-canary.7'],
    ['next', 'origin/next', 'preview-0.1.0-alpha.2'],
  ]);
  assertEquals(plan.manifest.channels.map((c) => [c.id, c.version]), [
    ['stable', 'v0.0.11'],
    ['canary', 'v0.0.12-canary.7'],
    ['next', 'preview-0.1.0-alpha.2'],
  ]);
});

Deno.test('assertSafeOutputDir permits nested repo or temp directories and rejects unsafe roots', () => {
  assertSafeOutputDir('/workspace/repo/.llm/tmp/pages-combined', '/workspace/repo');
  assertSafeOutputDir('/tmp/pages-combined', '/workspace/repo');
  assertThrows(() => assertSafeOutputDir('/', '/workspace/repo'), Error);
  assertThrows(() => assertSafeOutputDir('/workspace/repo', '/workspace/repo'), Error);
  assertThrows(() => assertSafeOutputDir('/home/agent', '/workspace/repo'), Error);
});

const VERSIONS = { stable: '1.2.3', canary: '1.2.4-canary.2', next: '2.0.0-alpha.1' };

/** A build that writes one page with its engine, environment, and version file content. */
const channelBuild = (engine: string, outputDir: string, link: string) =>
  `const env = Deno.env.toObject();
  const versions = env.DOCS_VERSIONS_FILE ? Deno.readTextFileSync(env.DOCS_VERSIONS_FILE) : '';
  Deno.mkdirSync('${outputDir}', { recursive: true });
  Deno.writeTextFileSync('${outputDir}/index.html', [
    '${engine}', env.DOCS_CHANNEL, env.DOCS_CHANNEL_LABEL, env.DOCS_SITE_BASE_URL,
    env.DOCS_PREVIEW ?? '-', JSON.parse(versions).next, '<a href="${link}">link</a>',
  ].join(' '));`;

/** A repository with the branches `main` and `next`, where `next` can have a documentation app. */
async function withRepository(
  app: Record<string, string>,
  run: (repoRoot: string, outputDir: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-assembly-test-' });
  const git = async (...args: string[]) => {
    const { success, stderr } = await new Deno.Command('git', {
      args: ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args],
      cwd: root,
    }).output();
    if (!success) throw new Error(new TextDecoder().decode(stderr));
  };
  const commit = async (files: Record<string, string>, ref: string) => {
    for (const [path, content] of Object.entries(files)) {
      await Deno.mkdir(dirname(join(root, path)), { recursive: true });
      await Deno.writeTextFile(join(root, path), content);
    }
    await git('add', '--all');
    await git('commit', '--quiet', '--no-gpg-sign', '--message', ref);
    await git('update-ref', `refs/remotes/origin/${ref}`, 'HEAD');
  };
  const task = (script: string) =>
    JSON.stringify({ tasks: { build: `deno run --no-config --no-lock -A ${script}` } });
  try {
    await git('init', '--quiet');
    await commit({
      'docs/site/_includes/layouts/base.vto': '<details data-version-switcher></details>',
      'docs/site/deno.json': task('build.ts'),
      'docs/site/build.ts': channelBuild('lume', '_site', '#'),
      'tools/docs-site/channels.ts': '',
    }, 'main');
    await commit({ 'README.md': 'next', ...app }, 'next');
    await run(root, join(root, 'output'));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

const documentationApp = (build: string) => ({
  'apps/docs/deno.json': JSON.stringify({
    tasks: { build: 'deno run --no-config --no-lock -A build.ts' },
  }),
  'apps/docs/build.ts': build,
});

Deno.test('assembleChannels builds official next with Fresh and redirects /next/preview/', async () => {
  await withRepository(
    documentationApp(channelBuild('fresh', 'dist', '/netscript/next/')),
    async (repoRoot, outputDir) => {
      const { engines, plan } = await assembleChannels({
        repoRoot,
        outputDir,
        versions: VERSIONS,
      });
      const page = (path: string) => Deno.readTextFile(join(outputDir, path, 'index.html'));
      assertEquals(engines, { stable: 'lume', canary: 'lume', next: 'fresh' });
      assertEquals(plan.manifest.channels.map((channel) => channel.version), [
        'main',
        'v1.2.4-canary.2',
        'v2.0.0-alpha.1',
      ]);
      const site = 'https://rickylabs.github.io/netscript/';
      assertStringIncludes(await page('.'), `lume stable main ${site} - 2.0.0-alpha.1`);
      assertStringIncludes(await page('canary'), `lume canary v1.2.4-canary.2 ${site}canary/ -`);
      assertStringIncludes(
        await page('next'),
        `fresh next v2.0.0-alpha.1 ${site}next/ - 2.0.0-alpha.1`,
      );
      const previewRedirect = await page('next/preview');
      assertStringIncludes(previewRedirect, 'content="0;url=/netscript/next/"');
      assertStringIncludes(previewRedirect, `href="${site}next/"`);
      // Only the app has the benchmarks, so the other channels send their readers there.
      for (const channel of ['.', 'canary']) {
        const benchmarks = await page(`${channel}/benchmarks`);
        assertStringIncludes(benchmarks, 'content="0;url=/netscript/next/benchmarks/"');
        assertStringIncludes(benchmarks, `href="${site}next/benchmarks/"`);
      }
      const receipt = JSON.parse(
        await Deno.readTextFile(join(outputDir, 'next', 'docs-provenance.json')),
      );
      assertEquals(receipt.channel, 'next');
      assertEquals(receipt.mount, '/netscript/next/');
      assertEquals('index.html' in receipt.files, true);
      assertEquals('preview/index.html' in receipt.files, true);
      assertEquals('versions.json' in receipt.files, false);
    },
  );
});

for (
  const [problem, app, expectedError] of [
    ['does not build', documentationApp('throw new Error("broken page");'), 'broken page'],
    [
      'has a dead link',
      documentationApp(channelBuild('fresh', 'dist', '/netscript/next/gone/')),
      'unresolved internal links',
    ],
  ] as const
) {
  Deno.test(`assembleChannels fails when the official next Fresh app ${problem}`, async () => {
    await withRepository(app, async (repoRoot, outputDir) => {
      await assertRejects(
        () => assembleChannels({ repoRoot, outputDir, versions: VERSIONS }),
        Error,
        expectedError,
      );
    });
  });
}

Deno.test('assembleChannels falls back to Lume when next has no documentation app', async () => {
  await withRepository({}, async (repoRoot, outputDir) => {
    const { engines } = await assembleChannels({ repoRoot, outputDir, versions: VERSIONS });
    assertEquals(engines, { stable: 'lume', canary: 'lume', next: 'lume' });
    const nextHtml = await Deno.readTextFile(join(outputDir, 'next', 'index.html'));
    assertStringIncludes(
      nextHtml,
      'lume next v2.0.0-alpha.1 https://rickylabs.github.io/netscript/next/ -',
    );
    for (const redirect of ['next/preview', 'next/benchmarks']) {
      await assertRejects(() => Deno.stat(join(outputDir, redirect)), Deno.errors.NotFound);
    }
  });
});

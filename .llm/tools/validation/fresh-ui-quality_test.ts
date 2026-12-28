import { BROWSER_PROJECT } from '../deps/standalone-projects.ts';
import { checkGeneratedFiles } from '../testing/check-generated-files.ts';
import {
  assert,
  assertEquals,
  assertNotEquals,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';
import { parse as parseYaml } from 'jsr:@eemeli/yaml@^2.9.1';

Deno.test('Fresh UI workflow trigger paths cover private-lock inputs and exclude docs/charts browser suites', async () => {
  const doc = parseYaml(await Deno.readTextFile('.github/workflows/fresh-ui-quality.yml')) as {
    on: { pull_request?: { paths?: string[] }; push?: { paths?: string[] } };
  };
  const pullRequestPaths = doc.on.pull_request?.paths;
  const pushPaths = doc.on.push?.paths;
  assertEquals(pullRequestPaths, pushPaths, 'pull_request and push paths must stay synchronized');

  for (
    const path of [
      'packages/*/deno.json',
      'packages/*/deno.jsonc',
      'packages/cli/e2e/deno.json',
      'packages/cli/e2e/deno.jsonc',
      'plugins/*/deno.json',
      'plugins/*/deno.jsonc',
      'deno.lock',
      'tools/fresh-ui-browser/**',
      '!tools/fresh-ui-browser/docs-tests/**',
      '!tools/fresh-ui-browser/charts-tests/**',
      '!tools/fresh-ui-browser/docs.playwright.config.ts',
      '!tools/fresh-ui-browser/docs.deno.json',
      '!tools/fresh-ui-browser/charts.playwright.config.ts',
      'packages/fresh/**',
      'packages/fresh-ui-themes/**',
      '!packages/fresh-ui/**/*.md',
      '!packages/fresh-ui/**/*.mdx',
    ]
  ) {
    assertEquals(pullRequestPaths?.includes(path), true, `pull_request paths missing ${path}`);
  }

  const browserIndex = pullRequestPaths?.indexOf('tools/fresh-ui-browser/**') ?? -1;
  assert(browserIndex >= 0);
  for (
    const negation of [
      '!tools/fresh-ui-browser/docs-tests/**',
      '!tools/fresh-ui-browser/charts-tests/**',
    ]
  ) {
    assert(
      (pullRequestPaths?.indexOf(negation) ?? -1) > browserIndex,
      `${negation} must follow tools/fresh-ui-browser/**`,
    );
  }
});

Deno.test('frozen Fresh UI check rejects lock drift without rewriting the lock', async () => {
  const root = await Deno.makeTempDir({ prefix: 'fresh-ui-frozen-lock-' });
  try {
    await Deno.writeTextFile(
      `${root}/deno.json`,
      `${JSON.stringify({ imports: { '@std/assert': 'jsr:@std/assert@1' } }, null, 2)}\n`,
    );
    await Deno.writeTextFile(
      `${root}/mod.ts`,
      "import { assert } from '@std/assert';\nassert(true);\n",
    );
    const staleLock = `${
      JSON.stringify({ version: '5', specifiers: {}, jsr: {}, npm: {} }, null, 2)
    }\n`;
    await Deno.writeTextFile(`${root}/deno.lock`, staleLock);

    const result = await checkGeneratedFiles({
      args: ['check', '--lock=deno.lock', '--frozen', 'mod.ts'],
      cwd: root,
    });

    assertNotEquals(result.code, 0);
    assertStringIncludes(new TextDecoder().decode(result.stderr), 'The lockfile is out of date');
    assertEquals(await Deno.readTextFile(`${root}/deno.lock`), staleLock);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

function assertBrowserDependabot(source: string): void {
  const active = source.split(/\r?\n/).filter((line) => !line.trimStart().startsWith('#')).join(
    '\n',
  );
  const entries = active.split(/^ {2}- /m).slice(1);
  const entry = entries.find((block) =>
    block.startsWith('package-ecosystem: "npm"\n') &&
    block.includes(`    directory: "/${BROWSER_PROJECT}"\n`)
  );
  assert(entry, 'Dependabot must own the registered browser npm directory');
  for (
    const value of [
      'interval: "weekly"',
      'versioning-strategy: increase',
      'labels: []',
      '      playwright:',
      '      axe:',
      '- "@playwright/test"',
      '- "playwright-core"',
      '- "@axe-core/playwright"',
      '- "axe-core"',
    ]
  ) assertStringIncludes(entry, value);
  for (
    const [group, packages] of [
      ['playwright', ['@playwright/test', 'playwright-core']],
      ['axe', ['@axe-core/playwright', 'axe-core']],
    ] as const
  ) {
    const block = entry.match(
      new RegExp(`^ {6}${group}:\\n([\\s\\S]*?)(?=^ {6}[a-z]|$(?![\\s\\S]))`, 'm'),
    )?.[1];
    assert(block, `missing update group ${group}`);
    for (const name of packages) assertStringIncludes(block, `          - "${name}"`);
  }
}

Deno.test('Dependabot owns exact browser manifest/lock and groups paired engine pins', async () => {
  const source = await Deno.readTextFile('.github/dependabot.yml');
  assertBrowserDependabot(source);
  await Deno.stat(`${BROWSER_PROJECT}/package.json`);
  await Deno.stat(`${BROWSER_PROJECT}/package-lock.json`);
  assertThrows(() =>
    assertBrowserDependabot(source.replace(`/${BROWSER_PROJECT}`, '/wrong-directory'))
  );
  assertThrows(() =>
    assertBrowserDependabot(
      source.replace('          - "playwright-core"', '          - "unpaired-playwright"'),
    )
  );
});

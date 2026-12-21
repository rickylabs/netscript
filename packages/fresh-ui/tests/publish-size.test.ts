import { assert, assertEquals } from '@std/assert';
import { walk } from 'jsr:@std/fs@1';
import { fromFileUrl, join, relative, toFileUrl } from '@std/path';
import {
  BLOCK_CSS_ITEM_TYPE,
  CHART_CSS_ITEMS,
  PAYLOAD_BUDGETS,
} from '../../../tools/docs-site/fresh-ui/payload-budgets.ts';
import { FRESH_UI_CORE_REGISTRY_CONTENT } from '../registry.generated.ts';
import { freshUiRegistryJson } from '../src/registry/fresh-ui-registry.ts';
import type { RegistryItem } from '../src/registry/registry-contract.ts';
import { getStyleSheets } from '../src/registry/style-sheets.ts';
import { FORM_RULES } from '../src/tokens/theme/component-forms.ts';

// Budget the actual uncompressed publish file set, not a directory approximation or tar size.
const PUBLISH_BUDGET_BYTES = 5_000_000;

type CssBudget = { readonly raw: number; readonly gzip: number };

/**
 * Theme CSS is budgeted with its own package, and the stylesheets of the documentation theme do not
 * ship; decide on the package-relative path only.
 */
function isComponentCssSource(path: string): boolean {
  return path.startsWith('registry/') && path.endsWith('.css') &&
    !path.startsWith('registry/theme/') && !path.startsWith('registry/styles/netscript/');
}

/** Inventory authored component CSS under one package root, wherever the checkout lives. */
async function componentCssSources(root: URL): Promise<string[]> {
  const sources: string[] = [];
  for await (
    const entry of walk(new URL('registry/', root), { exts: ['.css'], includeDirs: false })
  ) {
    const path = relative(fromFileUrl(root), entry.path).replaceAll('\\', '/');
    if (isComponentCssSource(path)) sources.push(path);
  }
  return sources.sort();
}

/** Package-relative stylesheets owned by the selected registry items. */
function registryItemCss(select: (item: RegistryItem) => boolean): string[] {
  const paths = freshUiRegistryJson.items.filter(select).flatMap((item) =>
    (item.files ?? []).map((file) => file.path.replace(/^packages\/fresh-ui\//, ''))
  );
  return [...new Set(paths.filter(isComponentCssSource))].sort();
}

// Stable ordering and one separator model the combined stylesheet before minification.
async function cssPayload(paths: readonly string[]): Promise<CssBudget> {
  const css = new TextEncoder().encode(
    paths.map((path) => FRESH_UI_CORE_REGISTRY_CONTENT[path]).join('\n'),
  );
  const compressed = await new Response(
    new Blob([css]).stream().pipeThrough(new CompressionStream('gzip')),
  ).arrayBuffer();
  return { raw: css.byteLength, gzip: compressed.byteLength };
}

async function assertCssBudget(
  t: Deno.TestContext,
  label: string,
  paths: readonly string[],
  budget: CssBudget,
): Promise<void> {
  const bytes = await cssPayload(paths);
  console.log(JSON.stringify({ [label]: { files: paths.length, bytes, budget } }));
  for (const kind of ['raw', 'gzip'] as const) {
    await t.step(`${label} ${kind}`, () => {
      assert(
        bytes[kind] <= budget[kind],
        `${label} ${kind} payload ${bytes[kind]} exceeds ${budget[kind]} bytes`,
      );
    });
  }
}

/** Sum the files `deno publish` would upload, exactly as the native dry run lists them. */
async function publishFileSet(root: URL): Promise<{ files: number; bytes: number }> {
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['publish', '--dry-run', '--allow-dirty'],
    cwd: root,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
    env: { NO_COLOR: '1' },
  }).output();
  const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
  assertEquals(result.code, 0, output);
  const files = [...output.matchAll(/^\s+(file:\/\/.+) \([^\n]+\)$/gm)].map((match) => match[1]);
  assert(files.length > 0, 'Native publish output must enumerate files');
  const sizes = await Promise.all(files.map(async (url) => (await Deno.stat(new URL(url))).size));
  return { files: files.length, bytes: sizes.reduce((sum, size) => sum + size, 0) };
}

async function assertPublishBudget(packageName: string, root: URL): Promise<void> {
  const { files, bytes } = await publishFileSet(root);
  console.log(
    JSON.stringify({ package: packageName, files, bytes, budget: PUBLISH_BUDGET_BYTES }),
  );
  assert(
    bytes <= PUBLISH_BUDGET_BYTES,
    `${packageName} published payload ${bytes} exceeds ${PUBLISH_BUDGET_BYTES} bytes`,
  );
}

Deno.test('component CSS inventory ignores theme directories above the package root', async () => {
  const checkout = await Deno.makeTempDir({ prefix: 'fresh-ui-css-inventory-' });
  try {
    const packageRoot = join(checkout, 'theme', 'netscript', 'packages', 'fresh-ui');
    const component = join(packageRoot, 'registry', 'components', 'ui', 'button.css');
    const preset = join(packageRoot, 'registry', 'theme', 'presets', 'studio-utility.css');
    for (const file of [component, preset]) {
      await Deno.mkdir(join(file, '..'), { recursive: true });
      await Deno.writeTextFile(file, '.ns-button { color: var(--ns-color-fg); }\n');
    }
    // The former absolute-path skip pattern matched this checkout's `/theme/` ancestor.
    assert(/[/\\]theme(?:[/\\]|$)/.test(component));
    assertEquals(
      await componentCssSources(toFileUrl(`${packageRoot}/`)),
      ['registry/components/ui/button.css'],
    );
  } finally {
    await Deno.remove(checkout, { recursive: true });
  }
});

Deno.test('shipped component CSS stays within raw and gzip budgets', async (t) => {
  const root = new URL('../', import.meta.url);
  const sources = await componentCssSources(root);
  const shipped = Object.keys(FRESH_UI_CORE_REGISTRY_CONTENT).filter(isComponentCssSource).sort();
  assert(sources.length > 0, 'Component CSS inventory must not be empty');
  assertEquals(shipped, sources, 'Budget must cover every authored and shipped CSS file');
  for (const path of shipped) {
    assertEquals(
      FRESH_UI_CORE_REGISTRY_CONTENT[path],
      await Deno.readTextFile(new URL(path, root)),
      `Stale shipped CSS: ${path}; run deno task gen:assets-barrel`,
    );
  }
  // The installer adds only the chosen style. Keep the original limit on everything shared,
  // and account for all the additional bytes of each style, even when styles share a sheet.
  const limits: Record<string, CssBudget> = {
    // Each style pays for the shared card and switch. Cupertino measures 11,941 raw / 2,967 gzip.
    // Tonal includes the avatar header, floating toolbar and wave at 20,950 raw / 4,652 gzip.
    'style-cupertino': { raw: 12_000, gzip: 3_000 },
    'style-tactile': { raw: 34_500, gzip: 5_400 },
    'style-tonal': { raw: 21_000, gzip: 4_800 },
    'style-fluent': { raw: 21_500, gzip: 4_600 },
    'style-brutal': { raw: 28_000, gzip: 5_200 },
    'style-bloom': { raw: 24_000, gzip: 5_400 },
    'style-liquid': { raw: 22_000, gzip: 5_000 },
  };
  const forms = shipped.filter((path) => path.startsWith('registry/forms/'));
  const expected = FORM_RULES.flatMap(({ name, values }) =>
    values.map((value) => `registry/forms/${name}/${value}.css`)
  );
  assertEquals(forms, expected.sort());
  await assertCssBudget(t, 'formsCss', forms, PAYLOAD_BUDGETS.formsCss);
  const shared = new Set(shipped.filter((path) => !path.startsWith('registry/forms/')));
  for (const item of freshUiRegistryJson.items) {
    const sheets = Object.values(getStyleSheets(item)).map((path) =>
      path.replace(/^packages\/fresh-ui\//, '')
    ).sort();
    if (!sheets.length) continue;
    const limit = limits[item.name];
    assert(limit, `Missing CSS limit for ${item.name}`);
    for (const sheet of sheets) {
      assert(shipped.includes(sheet), `Missing style sheet: ${sheet}`);
      shared.delete(sheet);
    }
    await assertCssBudget(t, item.name, sheets, limit);
    delete limits[item.name];
  }
  assertEquals(Object.keys(limits), [], 'A budget names a missing source style');
  await assertCssBudget(t, 'componentCss', [...shared], PAYLOAD_BUDGETS.componentCss);
});

Deno.test('modular chart and block CSS stay within their budgets', async (t) => {
  const names = new Set(freshUiRegistryJson.items.map((item) => item.name));
  for (const name of CHART_CSS_ITEMS) {
    assert(names.has(name), `Chart CSS budget names unknown registry item: ${name}`);
  }
  const shipped = new Set(Object.keys(FRESH_UI_CORE_REGISTRY_CONTENT));
  const groups = {
    chartsCss: registryItemCss((item) => CHART_CSS_ITEMS.includes(item.name)),
    blocksCss: registryItemCss((item) => item.type === BLOCK_CSS_ITEM_TYPE),
  } as const;
  for (const [label, paths] of Object.entries(groups) as [keyof typeof groups, string[]][]) {
    assert(paths.length > 0, `${label} must cover at least one stylesheet`);
    for (const path of paths) assert(shipped.has(path), `${label} names unshipped CSS: ${path}`);
    await assertCssBudget(t, label, paths, PAYLOAD_BUDGETS[label]);
  }
});

Deno.test('fresh-ui native publish file set stays below five MB', async () => {
  await assertPublishBudget('@netscript/fresh-ui', new URL('../', import.meta.url));
});

Deno.test('fresh-ui-themes native publish file set stays below five MB', async () => {
  await assertPublishBudget(
    '@netscript/fresh-ui-themes',
    new URL('../../fresh-ui-themes/', import.meta.url),
  );
});

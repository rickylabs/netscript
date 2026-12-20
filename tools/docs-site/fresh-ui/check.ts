import {
  COMPONENT_ROOT,
  type ComponentCatalog,
  DEFAULT_SCREEN,
  FINISHED_SCREEN,
  ICON_LIBRARIES,
} from './catalog.ts';
import { DOC_CONTENT_BUDGET } from '../../../packages/mcp/src/domain/docs/doc-retrieval-contract.ts';
import { documentedItems, inputHash, OUTPUT, registryItems, ROOT } from './generate.ts';
import { assertPayloadBudget, PAYLOAD_BUDGETS, payloadBytes } from './payload-budgets.ts';
import { dirname, join } from '@std/path';

/** Independent freshness verdict for an existing built site, without regenerating its inputs. */
export function assertCatalogFresh(
  catalog: ComponentCatalog,
  expected: readonly string[],
  hash: string,
): void {
  if (catalog.inputHash !== hash) {
    throw new Error('Fresh UI docs inputs changed; rebuild docs/site.');
  }
  if (JSON.stringify(expected) !== JSON.stringify(catalog.components.map((item) => item.name))) {
    throw new Error('Fresh UI registry coverage is stale; rebuild docs/site.');
  }
}

export async function checkGeneratedSite(): Promise<
  {
    components: number;
    presets: number;
    maximumPageBytes: number;
    builderPayload: Awaited<ReturnType<typeof checkBuilderPayload>>;
  }
> {
  const catalog: ComponentCatalog = JSON.parse(
    await Deno.readTextFile(join(OUTPUT, 'catalog.json')),
  );
  const expected = documentedItems(await registryItems()).map((item) => item.name);
  assertCatalogFresh(catalog, expected, await inputHash());
  for (const preset of catalog.presets) {
    const published = await Deno.readTextFile(
      join(ROOT, 'docs/site/_site/assets/fresh-ui/presets', preset.id + '.css'),
    );
    const source = await Deno.readTextFile(
      join(ROOT, 'packages/fresh-ui/registry/theme/presets', preset.id + '.css'),
    );
    // Lume may minify CSS; the preview catalog records the canonical values and browser tests
    // additionally verify computed roles. Every selected stylesheet must at least be present.
    if (!published.trim() || !source.trim()) throw new Error('Missing preset CSS: ' + preset.id);
    const colorSource = await Deno.readTextFile(
      join(ROOT, 'docs/site/_site/assets/fresh-ui/presets', preset.id + '.source.txt'),
    );
    if (colorSource !== source) throw new Error('Color field source differs: ' + preset.id);
  }
  let maximumPageBytes = 0;
  for (const name of expected) {
    const base = join(ROOT, 'docs/site/_site', COMPONENT_ROOT, name);
    const html = await Deno.readTextFile(join(base, 'index.html'));
    const markdown = await Deno.readTextFile(join(base, 'index.md'));
    for (
      const section of [
        'Live preview',
        'Install',
        'Usage and examples',
        'Props',
        'Keyboard',
        'Tokens',
      ]
    ) {
      if (!html.includes(section) || !markdown.includes(section)) {
        throw new Error(`${name}: missing ${section}`);
      }
    }
    const bytes = new TextEncoder().encode(markdown).byteLength;
    maximumPageBytes = Math.max(maximumPageBytes, bytes);
    if (bytes > DOC_CONTENT_BUDGET) {
      throw new Error(
        `${name}: agent twin ${bytes} exceeds ${DOC_CONTENT_BUDGET} bytes; split auxiliary reference details.`,
      );
    }
    if (!markdown.includes(`netscript ui:add ${name}`)) {
      throw new Error(`${name}: install command missing`);
    }
  }
  assertBuilderCoverage(
    catalog,
    await Deno.readTextFile(join(ROOT, 'docs/site/_site/create/index.html')),
  );
  return {
    components: expected.length,
    presets: catalog.presets.length,
    maximumPageBytes,
    builderPayload: await checkBuilderPayload(),
  };
}

/** Every shipped preset and icon set must be a selectable builder choice in the built page. */
export function assertBuilderCoverage(catalog: ComponentCatalog, html: string): void {
  const choices = (name: string) =>
    new Set(
      [...html.matchAll(new RegExp(`<input type="radio" name="${name}" value="([^"]+)"`, 'g'))]
        .map((match) => match[1]),
    );
  const themes = choices('theme');
  const missing = catalog.presets.map((preset) => preset.id).filter((id) => !themes.has(id));
  if (missing.length) throw new Error(`Theme builder is missing presets: ${missing.join(', ')}`);
  if (themes.size !== catalog.presets.length) {
    throw new Error('Theme builder offers presets that are not in the catalog.');
  }
  const icons = choices('icons');
  const absent = ICON_LIBRARIES.map((set) => set.id).filter((id) => !icons.has(id));
  if (absent.length) throw new Error(`Theme builder is missing icon sets: ${absent.join(', ')}`);
}

/**
 * Follow static imports from the builder and the preview bootstrap, then from the modules that the
 * first use of the preview adds: Preact and the default screen.
 */
export async function checkBuilderPayload(): Promise<{
  javascript: { raw: number; gzip: number };
  previewJavascript: { raw: number; gzip: number };
  presets: { raw: number; gzip: number };
  screen: { raw: number; gzip: number };
}> {
  const root = join(ROOT, 'docs/site/_site/assets/fresh-ui');
  const files: string[] = JSON.parse(await Deno.readTextFile(join(OUTPUT, 'bundle-files.json')));
  const chunk = (module: string): string => {
    const name = files.find((file) => new RegExp(`^${module}-[A-Z0-9]+\\.js$`).test(file));
    if (!name) throw new Error('Missing split preview module: ' + module);
    return name;
  };
  const seen = new Set<string>();
  let assets: Uint8Array<ArrayBuffer>[] = [];
  const visit = async (name: string): Promise<void> => {
    if (seen.has(name)) return;
    seen.add(name);
    const bytes = await Deno.readFile(join(root, 'js', name));
    assets.push(bytes);
    // Bundle output uses relative ESM imports. Dynamic imports are not part of the first load.
    for (
      const match of new TextDecoder().decode(bytes).matchAll(
        /(?:from\s*|import\s*)["'](\.[^"']+)["']/g,
      )
    ) {
      await visit(join(dirname(name), match[1]));
    }
  };
  for (const entry of ['builder.js', 'preview.js']) await visit(entry);
  const javascript = await payloadBytes(assets);
  assets = [];
  for (const entry of [chunk('live'), chunk(DEFAULT_SCREEN)]) await visit(entry);
  const previewJavascript = await payloadBytes(assets);
  const presets = await payloadBytes([await Deno.readFile(join(root, 'presets.json'))]);
  assertPayloadBudget('Builder JavaScript', javascript, PAYLOAD_BUDGETS.builderJavaScript);
  assertPayloadBudget(
    'Preview JavaScript',
    previewJavascript,
    PAYLOAD_BUDGETS.previewJavaScript,
  );
  assertPayloadBudget('Builder presets', presets, PAYLOAD_BUDGETS.builderPresets);
  const finished = await Deno.readTextFile(join(OUTPUT, FINISHED_SCREEN));
  const page = await Deno.readTextFile(join(root, 'screens/index.html'));
  // The site build writes `viewBox` in lower case and `inert` as `inert=""`.
  const same = (html: string) => html.toLowerCase().replaceAll('=""', '');
  if (!finished.includes('<h1') || !same(page).includes(same(finished))) {
    throw new Error('The preview page does not contain the finished first screen');
  }
  const screen = await payloadBytes([new TextEncoder().encode(finished)]);
  assertPayloadBudget('Finished screen', screen, PAYLOAD_BUDGETS.finishedScreen);
  return { javascript, previewJavascript, presets, screen };
}

if (import.meta.main) {
  console.log(JSON.stringify({ verdict: 'PASS', ...await checkGeneratedSite() }));
}

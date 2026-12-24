import {
  COMPONENT_ROOT,
  type ComponentCatalog,
  DEFAULT_SCREEN,
  FINISHED_SCREEN,
} from './catalog.ts';
import { DOC_CONTENT_BUDGET } from '../../../packages/mcp/src/domain/docs/doc-retrieval-contract.ts';
import { documentedItems, inputHash, OUTPUT, registryItems, ROOT } from './generate.ts';
import {
  assertPayloadBudget,
  type BuilderPayload,
  PAYLOAD_BUDGETS,
  payloadBytes,
} from './payload-budgets.ts';
import { PAGE, type PageFacts } from './create/facts.ts';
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
    new Set(
      (await Array.fromAsync(Deno.readDir(join(ROOT, 'docs/site/_site', PAGE.pictures))))
        .map(({ name }) => name),
    ),
  );
  return {
    components: expected.length,
    presets: catalog.presets.length,
    maximumPageBytes,
    builderPayload: await checkBuilderPayload(),
  };
}

/** The choices of the theme builder come from the facts in its page, and the wall has a picture of each. */
export function assertBuilderCoverage(
  catalog: ComponentCatalog,
  html: string,
  pictures: ReadonlySet<string>,
): void {
  const facts = html.match(new RegExp(`<script[^>]*id="${PAGE.facts}"[^>]*>([^<]+)</script>`));
  if (!facts) throw new Error('Theme builder has no facts about the themes.');
  const { themes }: PageFacts = JSON.parse(facts[1]);
  const offered = new Set(themes.map(({ id }) => id));
  const missing = catalog.presets.map(({ id }) => id).filter((id) => !offered.has(id));
  if (missing.length) throw new Error(`Theme builder is missing presets: ${missing.join(', ')}`);
  if (themes.length !== catalog.presets.length) {
    throw new Error('Theme builder offers presets that are not in the catalog.');
  }
  const absent = themes.flatMap(({ id }) =>
    ['light-desktop', 'light-phone', 'dark-desktop', 'dark-phone']
      .map((kind) => `${id}-${kind}.webp`)
  ).filter((name) => !pictures.has(name));
  if (absent.length) {
    throw new Error(
      `Theme builder has no picture ${absent.join(', ')}. ` +
        'tools/fresh-ui-browser/capture-themes.mjs draws them.',
    );
  }
}

interface Payload {
  readonly raw: number;
  readonly gzip: number;
}

/**
 * The page loads in steps, and each step has a ceiling: what it loads by itself, what the first use
 * of the app adds, and then the window with the choices, the list of settings and the wall of themes.
 * Each of the last three counts everything that it adds to a page where nothing else is open.
 */
export async function checkBuilderPayload(): Promise<Record<BuilderPayload, Payload>> {
  const root = join(ROOT, 'docs/site/_site/assets/fresh-ui');
  const files: string[] = JSON.parse(await Deno.readTextFile(join(OUTPUT, 'bundle-files.json')));
  const read = (name: string) => Deno.readFile(join(root, name));
  /** Every file that an entry imports. A dynamic import is not part of its load. */
  const closure = async (entries: readonly string[]): Promise<Set<string>> => {
    const seen = new Set<string>();
    const visit = async (name: string): Promise<void> => {
      if (seen.has(name)) return;
      seen.add(name);
      const code = new TextDecoder().decode(await read(join('js', name)));
      // Bundle output uses relative ESM imports.
      for (const [, path] of code.matchAll(/(?:from\s*|import\s*)["'](\.[^"']+)["']/g)) {
        await visit(join(dirname(name), path));
      }
    };
    for (const entry of entries) await visit(entry);
    return seen;
  };
  const chunk = (module: string): string => {
    const names = files.filter((file) => new RegExp(`^${module}-[A-Z0-9]+\\.js$`).test(file));
    if (names.length !== 1) throw new Error(`Expected one module ${module}, found ${names.length}`);
    return names[0];
  };
  const add = async (
    before: ReadonlySet<string>,
    entries: readonly string[],
    ...more: readonly string[]
  ): Promise<Payload> => {
    const scripts = [...await closure(entries)].filter((name) => !before.has(name));
    const paths = [...scripts.map((name) => join('js', name)), ...more];
    return await payloadBytes(await Promise.all(paths.map(read)));
  };
  // The marks on the app and the circle of the next look load after the first screen is there.
  const page = ['create.js', 'preview.js', chunk('mode'), chunk('reveal')];
  const app = [chunk('live'), chunk(DEFAULT_SCREEN)];
  const finished = await Deno.readTextFile(join(OUTPUT, FINISHED_SCREEN));
  const screens = await Deno.readTextFile(join(root, 'screens/index.html'));
  // The site build writes `viewBox` in lower case and `inert` as `inert=""`.
  const same = (html: string) => html.toLowerCase().replaceAll('=""', '');
  if (!finished.includes('<h1') || !same(screens).includes(same(finished))) {
    throw new Error('The preview page does not contain the finished first screen');
  }
  const payload: Record<BuilderPayload, Payload> = {
    builderJavaScript: await add(new Set(), page),
    builderStyles: await payloadBytes(
      await Promise.all(
        ['create/page.css', PAGE.frontNames, 'create/edit.css', PAGE.morph].map(read),
      ),
    ),
    builderPresets: await payloadBytes([await read('presets.json')]),
    finishedScreen: await payloadBytes([new TextEncoder().encode(finished)]),
    previewJavaScript: await add(await closure(page), app),
    builderEditor: await add(await closure([...page, ...app]), [chunk('window')]),
    builderList: await add(
      await closure(page),
      [chunk('list')],
      'create/list.css',
      PAGE.settings,
    ),
    builderWall: await add(await closure(page), [chunk('wall')], 'create/wall.css'),
  };
  for (const [name, bytes] of Object.entries(payload)) {
    assertPayloadBudget(name, bytes, PAYLOAD_BUDGETS[name as BuilderPayload]);
  }
  return payload;
}

if (import.meta.main) {
  console.log(JSON.stringify({ verdict: 'PASS', ...await checkGeneratedSite() }));
}

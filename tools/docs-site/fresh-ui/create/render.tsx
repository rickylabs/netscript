/** Draws the page of the theme builder in its first state. The site build runs this file. */
import { renderToString } from 'preact-render-to-string';
import type { ComponentCatalog } from '../catalog.ts';
import { CLI, PAGE, pageFile } from './facts.ts';
import { pageFacts, settingFacts } from './facts-build.ts';
import { firstPaint } from './first-paint.ts';
import { morphNames } from './morph-build.ts';
import { Page } from './page.tsx';
import { Footer, Header, NoScript } from './shell.tsx';
import { setup, state } from './state.ts';

const [catalogFile, output] = Deno.args;
const catalog: ComponentCatalog = JSON.parse(await Deno.readTextFile(catalogFile));
await Deno.mkdir(output, { recursive: true });
for (const kind of ['stable', 'preview'] as const) {
  const facts = pageFacts(catalog, CLI[kind]);
  setup(facts);
  const { code } = state.settled;
  // The end of a script element cannot stand inside of its data.
  const data = JSON.stringify(facts).replaceAll('<', '\\u003c');
  await Deno.writeTextFile(
    `${output}/${pageFile(kind)}`,
    `<script>${firstPaint(code)}</script>` + renderToString(<Header />) +
      renderToString(<NoScript cli={facts.cli} code={code} />) +
      `<div id="${PAGE.app}">${renderToString(<Page />)}</div>` + renderToString(<Footer />) +
      `<script type="application/json" id="${PAGE.facts}">${data}</script>`,
  );
}
const root = new URL('../../../../', import.meta.url);
const read = (path: string): Promise<string> => Deno.readTextFile(new URL(path, root));
const manifest: {
  readonly presets: Readonly<
    Record<string, { readonly schemes: Readonly<Record<string, Readonly<Record<string, string>>>> }>
  >;
} = JSON.parse(await read('packages/fresh-ui/registry/theme/tokens.json'));
const looks = Object.values(manifest.presets).flatMap(({ schemes }) => Object.values(schemes));
const charts = 'packages/charts/src/styles/';
const css = await Promise.all([
  ...[...Deno.readDirSync(new URL(charts, root))].filter(({ name }) => name.endsWith('.sheet.ts'))
    .map(({ name }) => charts + name),
  ...catalog.componentCssSources,
  ...Object.values(catalog.styleCssSources).flat(),
  'tools/docs-site/fresh-ui/preview.css',
].map(read));
await Deno.writeTextFile(
  `${output}/morph.json`,
  JSON.stringify(morphNames(looks, css.join('\n'))),
);
await Deno.writeTextFile(`${output}/settings.json`, JSON.stringify(settingFacts(catalog)));

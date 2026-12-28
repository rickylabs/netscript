import { FORM_RULES } from '../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import axis from '../../../packages/charts/src/styles/axis.sheet.ts';
import base from '../../../packages/charts/src/styles/base.sheet.ts';
import cohort from '../../../packages/charts/src/styles/cohort.sheet.ts';
import compare from '../../../packages/charts/src/styles/compare.sheet.ts';
import days from '../../../packages/charts/src/styles/days.sheet.ts';
import figure from '../../../packages/charts/src/styles/figure.sheet.ts';
import funnel from '../../../packages/charts/src/styles/funnel.sheet.ts';
import goal from '../../../packages/charts/src/styles/goal.sheet.ts';
import hours from '../../../packages/charts/src/styles/hours.sheet.ts';
import marks from '../../../packages/charts/src/styles/marks.sheet.ts';
import matrix from '../../../packages/charts/src/styles/matrix.sheet.ts';
import overTime from '../../../packages/charts/src/styles/over-time.sheet.ts';
import ranking from '../../../packages/charts/src/styles/ranking.sheet.ts';
import rows from '../../../packages/charts/src/styles/rows.sheet.ts';
import share from '../../../packages/charts/src/styles/share.sheet.ts';
import spread from '../../../packages/charts/src/styles/spread.sheet.ts';
import trend from '../../../packages/charts/src/styles/trend.sheet.ts';
import type { ComponentCatalog } from './catalog.ts';
import { PAGE } from './create/facts.ts';
import { createStyles } from './create/styles.ts';
import {
  DEFAULT_ICON_LIBRARY,
  DEFAULT_PRESET,
  DEFAULT_SCREEN,
  FINISHED_SCREEN,
  PREVIEW_ROOT,
  SCREENS_URL,
} from './catalog.ts';

/**
 * The stylesheets of the charts, which are the CSS modules that the Vite plugin imports in an app.
 * The first screen needs the first list. The screen with every chart loads the second one.
 */
const CHART_STYLES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'charts.css': {
    base,
    figure,
    goal,
    trend,
    axis,
    marks,
    'over-time': overTime,
    ranking,
    share,
  },
  'more-charts.css': { matrix, hours, days, funnel, cohort, spread, compare, rows },
};

interface CssAsset {
  path: string;
  sources: readonly string[];
  sourceSha256: string;
  sha256: string;
}

/**
 * Runs before the finished screen is painted. It sets light or dark, and lets the screen wait when
 * the address, or the address of the builder, asks for another look than the default one.
 */
const firstPaint = (defaultCode: string) =>
  `{
  const root = document.documentElement, query = new URLSearchParams(location.search);
  const standard = ${
    JSON.stringify({
      theme: DEFAULT_PRESET,
      component: DEFAULT_SCREEN,
      icons: DEFAULT_ICON_LIBRARY,
    })
  };
  let scheme = query.get('scheme'), code;
  try {
    if (parent !== window) {
      scheme ??= parent.document.documentElement.dataset.scheme;
      const { search, hash } = parent.location;
      code = hash.startsWith('#theme=') ? hash : new URLSearchParams(search).get('preset');
    }
  } catch {}
  scheme ??= matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  root.dataset.scheme = scheme === 'dark' ? 'dark' : 'light';
  query.delete('scheme');
  if (code && code !== ${JSON.stringify(defaultCode)}) root.dataset.previewWait = 'builder';
  else if ([...query].some(([name, value]) => value !== (standard[name] ?? ''))) {
    root.dataset.previewWait = 'address';
  }
}`;

/** Browser assets shared by the two static sites. Lume also checks its compiled CSS. */
export async function* previewAssets(
  catalog: ComponentCatalog,
  compile?: (path: string, bytes: Uint8Array) => Uint8Array,
): AsyncGenerator<{ url: string; content: string; internal?: boolean; nav_hide?: boolean }> {
  const output = new URL('../../../.llm/tmp/fresh-ui-docs/', import.meta.url);
  const manifest: CssAsset[] = [];
  const hash = async (bytes: Uint8Array): Promise<string> =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)).toHex();
  // Use Lume's actual transformer/defaults so canonical source and published bytes are both attested.
  const css = async (
    path: string,
    content: string,
    sources: readonly string[],
  ): Promise<{ url: string; content: string }> => {
    const bytes = new TextEncoder().encode(content);
    const compiled = compile?.(path, bytes) ?? bytes;
    manifest.push({ path, sources, sourceSha256: await hash(bytes), sha256: await hash(compiled) });
    return { url: PREVIEW_ROOT + path, content };
  };
  for (const file of ['catalog.json', 'presets.json']) {
    yield { url: PREVIEW_ROOT + file, content: await Deno.readTextFile(new URL(file, output)) };
  }
  const bundles: string[] = JSON.parse(
    await Deno.readTextFile(new URL('bundle-files.json', output)),
  );
  for (const file of bundles) {
    yield {
      url: PREVIEW_ROOT + 'js/' + file,
      content: await Deno.readTextFile(new URL('js/' + file, output)),
    };
  }
  for (const [file, sheets] of Object.entries(CHART_STYLES)) {
    yield await css(
      file,
      Object.values(sheets).join('\n'),
      Object.keys(sheets).map((name) => `packages/charts/src/styles/${name}.sheet.ts`),
    );
  }
  yield await css(
    'components.css',
    await Deno.readTextFile(new URL('components.css', output)),
    catalog.componentCssSources,
  );
  // The separate bundle is requested only when the preview needs a component form.
  const sources = FORM_RULES.flatMap(({ name, values }) =>
    values.map((value) => `packages/fresh-ui/registry/forms/${name}/${value}.css`)
  ).sort();
  yield await css(
    'forms.css',
    (await Promise.all(
      sources.map((source) => Deno.readTextFile(new URL('../../../' + source, import.meta.url))),
    )).join('\n'),
    sources,
  );
  for (const [file, source] of [['docs.css', 'styles.css'], ['preview.css', 'preview.css']]) {
    yield await css(
      file,
      await Deno.readTextFile(
        new URL(source, import.meta.url),
      ),
      ['tools/docs-site/fresh-ui/' + source],
    );
  }
  for await (const { path, content, sources } of createStyles()) {
    yield await css(path, content, sources);
  }
  for (const file of [PAGE.settings, PAGE.morph]) {
    yield { url: PREVIEW_ROOT + file, content: await Deno.readTextFile(new URL(file, output)) };
  }
  for (const preset of catalog.presets) {
    const source = 'packages/fresh-ui/registry/theme/presets/' + preset.id + '.css';
    const content = await Deno.readTextFile(new URL('../../../' + source, import.meta.url));
    // Use one link for the preset so its tokens and the matching shapes switch together.
    const sheets = preset.style ? catalog.styleCssSources[preset.style] : [];
    const styles = await Promise.all(
      sheets.map((path) => Deno.readTextFile(new URL('../../../' + path, import.meta.url))),
    );
    yield await css('presets/' + preset.id + '.css', [content, ...styles].join('\n'), [
      source,
      ...sheets,
    ]);
    // The color field needs the stylesheet an app starts with, before the site compiles it.
    yield { url: PREVIEW_ROOT + 'presets/' + preset.id + '.source.txt', content };
  }
  yield { url: PREVIEW_ROOT + 'css-manifest.json', content: JSON.stringify(manifest) };
  yield {
    url: `${PREVIEW_ROOT}preview/widget/`,
    internal: true,
    nav_hide: true,
    content:
      '<!doctype html><html lang="en"><title>Static widget example</title><body><p>A resolved host widget renders inside this sandbox.</p></body></html>',
  };
  const finished = await Deno.readTextFile(new URL(FINISHED_SCREEN, output));
  const theme = catalog.presets.find((preset) => preset.id === DEFAULT_PRESET)!;
  // The screen has its own main element.
  const screen = `<script>${
    firstPaint(theme.code)
  }</script><div id="preview" data-finished="${DEFAULT_SCREEN}">${finished}</div>`;
  const previews = [
    [PREVIEW_ROOT + 'preview/', '', '<main id="preview"><p>Loading Fresh UI preview…</p></main>'],
    [
      SCREENS_URL,
      ` data-theme="${theme.language}" data-flavor="${
        theme.flavor ?? ''
      }" data-density="${theme.density.toLowerCase()}" data-scheme="light" data-icons="${DEFAULT_ICON_LIBRARY}"`,
      screen,
    ],
  ];
  for (const [url, look, main] of previews) {
    yield {
      url,
      internal: true,
      nav_hide: true,
      content:
        `<!doctype html><html lang="en"${look}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fresh UI live preview</title><link id="preview-fonts" rel="stylesheet" href="/assets/fonts/themes/studio-utility.css"><link rel="stylesheet" href="${PREVIEW_ROOT}charts.css"><link rel="stylesheet" href="${PREVIEW_ROOT}components.css"><link id="preview-tokens" rel="stylesheet" href="${PREVIEW_ROOT}presets/studio-utility.css"><link rel="stylesheet" href="${PREVIEW_ROOT}preview.css"></head><body>${main}<script type="module" src="${PREVIEW_ROOT}js/preview.js"></script></body></html>`,
    };
  }
}

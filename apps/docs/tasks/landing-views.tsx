/**
 * The views in the chapter about agents. The compiler of A2UI reads what a model wrote, and the
 * renderer of the packages turns it into HTML, so the page shows what an app shows.
 */
import { join } from '@std/path';
import { renderToString } from 'preact-render-to-string';
import { BASIC_CATALOG_DEFINITION } from '@netscript/ai/a2ui';
import { compileExpress } from '@netscript/ai/a2ui/express';
import { ChartProvider } from '@netscript/charts';
import { CHARTS_A2UI_CATALOG, CHARTS_CATALOG_COMPONENT_ENTRIES } from '@netscript/charts/a2ui';
import {
  A2uiSurface,
  composeA2uiCatalogs,
  createFreshUiA2uiRegistry,
  FRESH_UI_A2UI_CATALOG,
} from '@netscript/fresh-ui/a2ui';
import { ICON_SETS, IconProvider } from '@netscript/fresh-ui/primitives';
import { chartSettings } from '../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import { DEFAULT_ICON_LIBRARY } from '../../../tools/docs-site/fresh-ui/catalog.ts';
import { readPlainLines } from '../landing/code.ts';
import { VIEWS } from '../landing/data/agents.ts';
import type { ViewSource } from '../landing/model.ts';
import { Floor } from '../landing/views/floor.tsx';
import { APP_ROOT } from './app.ts';
import { minifyCss } from './styles.ts';

const VIEWS_DIR = join(APP_ROOT, 'landing/views');
/** The files of the theme preview. The document of the views stands next to `assets/`. */
const PREVIEW_FILES = '../assets/fresh-ui/';

interface Views {
  readonly sources: Readonly<Record<string, ViewSource>>;
  /** One document with all views. The chapter shows one of them. */
  readonly page: string;
}

export async function readViews(): Promise<Views> {
  const sources: Record<string, ViewSource> = {};
  const parts: string[] = [];
  for (const { value, file } of VIEWS) {
    const text = (await Deno.readTextFile(join(VIEWS_DIR, file))).trimEnd();
    const isApp = file.endsWith('.json');
    sources[value] = { lines: readPlainLines(text, isApp ? 'json' : 'ts'), size: text.length };
    const html = isApp ? renderToString(<Floor />) : renderExpress(text, file);
    parts.push(`<div data-view="${value}" hidden>${html}</div>`);
  }
  const css = minifyCss(await Deno.readTextFile(join(VIEWS_DIR, 'view.css')));
  return { sources, page: writePage(css, parts.join('')) };
}

function renderExpress(source: string, file: string): string {
  const catalogs = composeA2uiCatalogs(
    BASIC_CATALOG_DEFINITION,
    FRESH_UI_A2UI_CATALOG,
    CHARTS_A2UI_CATALOG,
  );
  const registry = createFreshUiA2uiRegistry().extend(CHARTS_CATALOG_COMPONENT_ENTRIES);
  const messages = compileExpress(source, catalogs);
  const [start] = messages;
  if (!('createSurface' in start)) throw new Error(`${file} does not start with a surface.`);
  const errors: unknown[] = [];
  const html = renderToString(
    <IconProvider iconSet={ICON_SETS[DEFAULT_ICON_LIBRARY]}>
      <ChartProvider settings={chartSettings({})}>
        <A2uiSurface
          surfaceId={start.createSurface.surfaceId}
          messages={messages}
          catalogs={catalogs}
          registry={registry}
          onError={(error) => errors.push(error)}
        />
      </ChartProvider>
    </IconProvider>,
  );
  if (errors.length > 0) throw new Error(`${file} does not render: ${JSON.stringify(errors)}`);
  // The settings of the charts are for the browser, and nothing runs in this document.
  return html.replace(/<script\b[^>]*>.*?<\/script\s*>/gis, '');
}

function writePage(css: string, views: string): string {
  const sheet = (href: string, attributes = '') =>
    `<link rel="stylesheet" href="${PREVIEW_FILES}${href}"${attributes}>`;
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex"><title>Views</title>' +
    sheet('charts.css') + sheet('components.css') + sheet('preview.css', ' id="after-theme"') +
    `<style>${css}</style></head><body>${views}</body></html>`;
}

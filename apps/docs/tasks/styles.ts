import baseChart from '../../../packages/charts/src/styles/base.sheet.ts';
import ranking from '../../../packages/charts/src/styles/ranking.sheet.ts';
import { buildRegistryCss } from '@netscript/fresh-ui/css';
import { parseThemeDocument } from '@netscript/fresh-ui/theme';
import theme from '../theme.json' with { type: 'json' };
import type { ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { siteAddress } from './options.ts';
import { join } from '@std/path';
import { APP_ROOT } from './app.ts';

const LANDING_SHEETS = [
  'tokens',
  'base',
  'controls',
  'header',
  'code',
  'hero',
  'why',
  'levels',
  'contracts',
  'client',
  'pages',
  'interface',
  'components',
  'jobs',
  'live',
  'sign-in',
  'agents',
  'plugins',
  'trace',
  'deploy',
  'benchmarks',
  'included',
  'start',
  'desktop',
  'closing',
  'no-script',
];

const read = (name: string) => Deno.readTextFileSync(join(APP_ROOT, 'assets', name + '.css'));

/** A sheet that the Lume build of the documentation uses as well. */
const readShared = (name: string) =>
  Deno.readTextFileSync(join(APP_ROOT, '../../docs/site/styles', name + '.css'));

/** Collapse CSS whitespace and comments while leaving quoted string literals verbatim. */
export function minifyCss(css: string): string {
  const strings: string[] = [];
  const placeholder = (s: string) => `__CSSSTR_${strings.push(s) - 1}__`;
  const stripped = css
    .replace(
      /\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g,
      (m) => m.startsWith('/*') ? '' : placeholder(m),
    )
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};,>])\s*/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/:\s+/g, ':')
    .replaceAll(';}', '}')
    .trim();
  return stripped.replace(/__CSSSTR_(\d+)__/g, (_, i) => strings[Number(i)]);
}

/** The addresses of the font files at the place where the site is published. */
function resolveFonts(css: string): string {
  return css.replaceAll("url('/fonts/", "url('" + resolveDocsUrl(siteAddress(), '/fonts/'));
}

/** The styles of the landing page. A chapter stands after the parts that it changes. */
export async function writeLandingStyles(): Promise<string> {
  const file = 'docs-ui/landing.css';
  const css = LANDING_SHEETS.map((name) =>
    Deno.readTextFileSync(join(APP_ROOT, 'landing/styles', name + '.css'))
  );
  await Deno.writeTextFile(
    join(APP_ROOT, 'static', file),
    minifyCss(resolveFonts(read('fonts') + css.join('\n'))),
  );
  return file;
}

/** The styles of the charts below the first figure of the benchmarks. */
export function benchmarkCharts(): string {
  return minifyCss(read('benchmark-charts'));
}

/** The names of the variables that `css` reads. */
function readersOf(css: string): Set<string> {
  return new Set(Array.from(css.matchAll(/var\(\s*(--[\w-]+)/g), (match) => match[1]));
}

/**
 * The colours and sizes of the landing page, as far as `css` uses them. In the documentation
 * `--line` is a whole border, as the code blocks and the theme builder expect, so the colour of a
 * thin line is `--hair` here.
 */
export function buildPalette(css: string): string {
  const tokens = minifyCss(Deno.readTextFileSync(join(APP_ROOT, 'landing/styles/tokens.css')))
    .replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\}/g, '')
    .replace(/--line\b/g, '--hair');
  // What the frame sets itself stays out, or a sheet that arrives later would undo it.
  const frame = new Set(Array.from(read('docs').matchAll(/[{;\s](--[\w-]+)\s*:/g), (m) => m[1]));
  const blocks = Array.from(tokens.matchAll(/([^{}]+)\{([^{}]+)\}/g), ([, selector, body]) => ({
    selectors: selector.split(','),
    values: body.split(';').map((line): [string, string] => {
      const colon = line.indexOf(':');
      return [line.slice(0, colon), line.slice(colon + 1)];
    }),
  }));
  const parts = [':root', "[data-scheme='dark']"].map((selector) => ({
    selector,
    values: blocks.filter(({ selectors }) => selectors.includes(selector)).flatMap((b) => b.values),
  }));
  const used = readersOf(css);
  // A colour can point to another colour.
  for (let size = -1; size < used.size;) {
    size = used.size;
    for (const [name, value] of parts.flatMap(({ values }) => values)) {
      if (used.has(name)) { for (const reader of readersOf(value)) used.add(reader); }
    }
  }
  return parts.map(({ selector, values }) =>
    `${selector}{${
      values.filter(([name]) => used.has(name) && !frame.has(name)).map((pair) => pair.join(':'))
        .join(';')
    }}`
  ).join('');
}

/** Each route has one sheet: the frame, its own parts and the roles of the registry that they use. */
export async function writeStyles(pages: ManifestPage[]): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const dir = join(APP_ROOT, 'static/docs-ui');
  await Deno.mkdir(dir, { recursive: true });
  const output = new Set<string>();
  async function sheet(name: string, components: string[], css: string, external = '') {
    const file = 'docs-ui/' + name + '.css';
    if (output.has(file)) return file;
    output.add(file);
    // The frame sets the roles that it knows. The registry adds the others and the components.
    const own = new Set(Array.from(css.matchAll(/(--ns-[\w-]+)\s*:/g), (match) => match[1]));
    const readers = [...readersOf(css + external)]
      .filter((name) => name.startsWith('--ns-') && !own.has(name));
    const registry = components.length || readers.length
      ? buildRegistryCss({ theme: parseThemeDocument(theme), components, readers })
      : '';
    await Deno.writeTextFile(
      join(APP_ROOT, 'static', file),
      minifyCss(registry + buildPalette(css + external) + css),
    );
    return file;
  }
  const frame = resolveFonts(read('fonts') + read('docs'));
  await sheet('search', [], read('search'));
  await sheet('viewer', [], readShared('diagram') + readShared('figures') + read('viewer'));
  await sheet('menus', [], read('lists') + read('menus'));
  result['/docs/'] = await sheet('hub', [], frame + read('hub'));
  result['/explore/'] = await sheet('explore', [], frame + read('tools') + read('explorer'));
  result['/benchmarks/'] = await sheet(
    'benchmarks',
    [],
    frame + read('tools') + baseChart + ranking + read('benchmarks'),
    read('benchmark-charts'),
  );
  const shell = frame + read('sections');
  const reader = shell + read('manifest-shell');
  const article = reader + read('lists') + read('article');
  const code = read('code');
  for (const { logicalUrl: path, articleHtml: html } of pages) {
    if (path === '/') result[path] = await writeLandingStyles();
    else if (path === '/create/') {
      const builder = Deno.readTextFileSync(
        new URL('../../../tools/docs-site/fresh-ui/styles.css', import.meta.url),
      );
      result[path] = await sheet('builder', [], shell, builder);
    } else if (path === '/comparisons/benchmarks/') {
      const comparison = Deno.readTextFileSync(
        new URL('../../../docs/site/styles/benchmarks.css', import.meta.url),
      );
      result[path] = await sheet('comparison', [], reader + comparison + read('comparison'));
    } else if (html.includes('class="ns-design"')) {
      const design = Deno.readTextFileSync(
        new URL('../../../docs/site/_components/design/styles.css', import.meta.url),
      );
      result[path] = await sheet('design', [], article + read('design') + code, design);
    } else {
      const hasCode = /<(?:code|pre)[\s>]|ns-code|data-type-card|\b(?:code|hljs)-/.test(html);
      const hasFigure = html.includes('class="ns-diagram"');
      const hasTree = html.includes('ns-file-tree--root');
      const name = ['article', hasCode && 'code', hasFigure && 'figure', hasTree && 'tree'];
      result[path] = await sheet(
        name.filter(Boolean).join('-'),
        [],
        article + (hasCode ? code : '') +
          (hasFigure ? readShared('diagram') + readShared('figures') : '') +
          (hasTree ? readShared('file-tree') : ''),
      );
    }
  }
  return result;
}

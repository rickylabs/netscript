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
import { buildPalette } from './palette.ts';
import { usedRules } from './registry-rules.ts';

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

/** Keep interaction styles intact. Each route requests only the registry surfaces it uses. */
export async function writeStyles(pages: ManifestPage[]): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const dir = join(APP_ROOT, 'static/docs-ui');
  await Deno.mkdir(dir, { recursive: true });
  const output = new Set<string>();
  async function sheet(name: string, components: string[], css: string, external = '') {
    const file = 'docs-ui/' + name + '.css';
    if (output.has(file)) return file;
    output.add(file);
    const readers = Array.from((css + external).matchAll(/var\(\s*(--ns-[\w-]+)/g), (m) => m[1]);
    const registry = buildRegistryCss({
      theme: parseThemeDocument(theme),
      components,
      readers: [...readers, '--ns-icon-stroke-width'],
    });
    const sheetOverrides = components.includes('sheet')
      ? ':root dialog[data-scope=sheet][data-part=content]{background:var(--ns-card);border-color:var(--ctrl);border-radius:0;max-height:82dvh}:root dialog[data-scope=sheet][data-part=content]::before{display:none}dialog .ns-sheet__body{padding:0}'
      : '';
    await Deno.writeTextFile(
      join(APP_ROOT, 'static', file),
      usedRules(minifyCss(registry)) + minifyCss(buildPalette(css) + css + sheetOverrides),
    );
    return file;
  }
  const common = resolveFonts(read('fonts')) + read('docs');
  const manifestShell = read('manifest-shell');
  await sheet('search', ['command-palette', 'dialog'], read('search'));
  await sheet('viewer', [], readShared('diagram') + readShared('figures') + read('viewer'));
  result['/explore/'] = await sheet('explore', ['sheet'], common + read('explorer'));
  result['/benchmarks/'] = await sheet(
    'benchmarks',
    [],
    common + baseChart + ranking + read('benchmarks'),
  );
  for (const { logicalUrl: path, articleHtml: html } of pages) {
    if (path === '/') result[path] = await writeLandingStyles();
    else if (path === '/create/') {
      // The theme builder brings its own styles, and needs only the fonts of the docs.
      const file = result[path] = 'docs-ui/fonts.css';
      await Deno.writeTextFile(join(APP_ROOT, 'static', file), minifyCss(resolveFonts(read('fonts'))));
    } else if (path === '/comparisons/benchmarks/') {
      result[path] = await sheet(
        'comparison',
        ['sheet'],
        common + manifestShell +
          readShared('benchmarks'),
      );
    } else {
      const enterprise = html.includes('assets/docs/pg18.css');
      const hasCode = !enterprise ||
        /<(?:code|pre)[\s>]|ns-code|data-type-card|\b(?:code|hljs)-/.test(html);
      const components: string[] = enterprise ? [] : ['sheet'];
      if (!enterprise) components.push('sidebar-shell');
      if (html.includes('class="ns-card"')) components.push('card');
      const hasFigure = html.includes('class="ns-diagram"');
      const hasTree = html.includes('ns-file-tree--root');
      const parts = [
        ...(enterprise ? ['enterprise'] : components),
        ...(hasCode ? ['code'] : []),
        ...(hasFigure ? ['figure'] : []),
        ...(hasTree ? ['tree'] : []),
      ];
      result[path] = await sheet(
        parts.join('-'),
        components,
        common + read('article') + (hasCode ? read('code') : '') +
          (hasFigure ? readShared('diagram') + readShared('figures') : '') +
          (hasTree ? readShared('file-tree') : '') + manifestShell,
      );
    }
  }
  return result;
}

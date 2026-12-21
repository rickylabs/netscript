import { fromFileUrl, join } from '@std/path';
import { preprocessCSS, resolveConfig } from 'vite';
import {
  assertBenchmarkHtml,
  assertBuilderHtml,
  assertHomeHtml,
  shouldStripBenchmarkAtRule,
  shouldStripBenchmarkSelector,
  shouldStripBuilderSelector,
  shouldStripHomeSelector,
} from './benchmark-styles-policy.ts';
import { FILE_TREE, shorten } from './page-styles.ts';
import { readValueNames, removeUnusedValues } from './styles.ts';

const THEME = new URL(
  '../../../packages/fresh-ui/registry/theme/presets/netscript.css',
  import.meta.url,
);

/** Fresh collects the server imports of the shared page route into one sheet. Keep its
 * charts on the benchmark page and omit article components from the home page. */
export async function pageSheets(
  dist: string,
  base: string,
  manifest = false,
): Promise<(html: string, path: string, slice?: boolean) => string> {
  const dir = join(dist, 'assets');
  const files = Array.from(Deno.readDirSync(dir)).filter((file) => file.name.endsWith('.css'));
  const sheets = await Promise.all(
    files.map(async ({ name }) => ({ name, css: await Deno.readTextFile(join(dir, name)) })),
  );
  const chartSheets = sheets.filter((sheet) => sheet.css.includes('@layer ns-chart.'));
  const charts =
    chartSheets.find((sheet) =>
      sheet.name !== 'benchmarks.css' && !sheet.name.startsWith('fresh-island__')
    ) ??
      chartSheets[0];
  const docs = sheets.find((sheet) => sheet.css.includes('.docs-article'));
  if (!charts || !docs) throw new Error('Missing benchmark styles');
  // Keep scheme-aware chart palette tokens from the theme preset on the benchmark page without
  // bloating the shared stylesheet of non-benchmark pages.
  const themeConfig = await resolveConfig({
    configFile: false,
    css: {
      postcss: {
        plugins: [{
          postcssPlugin: 'docs:benchmark-theme-tokens',
          Rule(rule) {
            rule.walkDecls((decl) => {
              if (!decl.prop.startsWith('--ns-')) decl.remove();
            });
            if (rule.nodes.length === 0) rule.remove();
          },
          AtRule(atRule) {
            if (atRule.nodes && atRule.nodes.length === 0) atRule.remove();
          },
        }],
      },
    },
  }, 'build');
  const themeTokens = await preprocessCSS(
    await Deno.readTextFile(THEME),
    join(dir, 'benchmark-theme.css'),
    themeConfig,
  );
  function sheetConfig(page: 'home' | 'benchmark' | 'builder' | 'architecture') {
    const strip = {
      architecture: (selector: string) =>
        /\.(?:ns-(?:alert|panel|inline-notice)|docs-(?:related|callout|step|table|note|replaces))\b/
          .test(selector),
      benchmark: shouldStripBenchmarkSelector,
      builder: shouldStripBuilderSelector,
      home: shouldStripHomeSelector,
    }[page];
    return resolveConfig({
      configFile: false,
      css: {
        postcss: {
          plugins: [{
            postcssPlugin: 'docs:' + page,
            AtRule(rule) {
              if (page === 'benchmark' && shouldStripBenchmarkAtRule(rule.name, rule.params)) {
                rule.remove();
              }
            },
            Rule(rule) {
              rule.selectors = rule.selectors.filter((selector) => !strip(selector));
              if (!rule.selector) rule.remove();
            },
          }],
        },
      },
    }, 'build');
  }
  // The dashboard replaces the article shell and the default chart cards. Keep the
  // package geometry for plots and axes. The page supplies its own rows and legends.
  const geometry = await preprocessCSS(
    charts.css,
    join(dir, 'geometry.css'),
    await resolveConfig({
      configFile: false,
      css: {
        postcss: {
          plugins: [{
            postcssPlugin: 'docs:plot-geometry',
            Rule(rule) {
              const plot = /data-chart=["']?(?:scatter|radar|flow|swarm)["']?\]/.test(
                rule.selector,
              );
              const axes = /data-chart=["']?axes["']?\]/.test(rule.selector) &&
                !/data-part=(?:bar|brush|column|cross|cursor|groups|marked|readout|strip|pin|over|label|units)|data-half|data-split|data-min|data-kind=bar/
                  .test(rule.selector);
              if (!plot && !axes) rule.remove();
            },
            AtRule(rule) {
              if (rule.name === 'property' || rule.name === 'keyframes') rule.remove();
            },
          }],
        },
      },
    }, 'build'),
  );
  const fonts = docs.css.match(/@font-face\s*\{[^}]+\}/g)?.join('') ?? '';
  const layout = await Deno.readTextFile(new URL('../assets/benchmarks.css', import.meta.url));
  const header = await Deno.readTextFile(new URL('../assets/header.css', import.meta.url));
  const result = await preprocessCSS(
    fonts + themeTokens.code + geometry.code + layout + header,
    join(dir, 'benchmarks.css'),
    await sheetConfig('benchmark'),
  );
  const output = shorten(removeUnusedValues(result.code));
  await Deno.writeTextFile(join(dir, 'benchmarks.css'), output);
  const home = await preprocessCSS(docs.css, join(dir, 'home.css'), await sheetConfig('home'));
  const readers = await readValueNames(
    join(import.meta.dirname!, '../assets/parts'),
    join(import.meta.dirname!, '../components/drawings'),
    FILE_TREE,
  );
  await Deno.writeTextFile(join(dir, 'home.css'), removeUnusedValues(home.code, readers));
  // Create shares the home shell, but supplies its own editor instead of article code blocks.
  // Compress the shell and the builder together, keeping the shared preview assets intact.
  const builderCss = await Deno.readTextFile(
    new URL('../../../tools/docs-site/fresh-ui/styles.css', import.meta.url),
  );
  const builder = await preprocessCSS(
    docs.css + builderCss,
    join(dir, 'builder.css'),
    await sheetConfig('builder'),
  );
  await Deno.writeTextFile(join(dir, 'builder.css'), shorten(removeUnusedValues(builder.code)));
  const architecture = await preprocessCSS(
    docs.css,
    join(dir, 'architecture.css'),
    await sheetConfig('architecture'),
  );
  await Deno.writeTextFile(
    join(dir, 'architecture.css'),
    removeUnusedValues(architecture.code, readers),
  );
  if (manifest) {
    // Keep the app's type, navigation controls, sheet and contextual syntax colours.
    // The rendered articles bring their own component markup and example styles.
    const source = await Deno.readTextFile(
      new URL('../assets/parts/manifest.css', import.meta.url),
    );
    const filtered = await preprocessCSS(
      docs.css,
      join(dir, 'manifest.css'),
      await resolveConfig({
        configFile: false,
        css: {
          postcss: {
            plugins: [{
              postcssPlugin: 'docs:manifest-shell',
              AtRule(rule) {
                if (
                  rule.name === 'keyframes' && rule.params !== 'ns-sheet-enter-bottom' &&
                  rule.params !== 'ns-sheet-backdrop-in'
                ) rule.remove();
              },
              Rule(rule) {
                if (
                  /^(?:main|\[data-|\.docs-header|\.docs-sheet-link--sections)|data-side=right|\.docs-sheet--menu \.docs-(?:sections|search)|\.docs-sheet \.docs-section-links/
                    .test(rule.selector) && !rule.selector.includes('data-theme')
                ) {
                  rule.remove();
                  return;
                }
                if (
                  /\.(?:docs-(?:logo|skip|sheet|search|icon-button)|code-(?:comment|function|keyword|number|property|punctuation|string|tag|type))|data-scope=.?(?:sheet|theme)/
                    .test(rule.selector)
                ) return;
                if (/\.[a-z]|data-scope/.test(rule.selector)) rule.remove();
              },
            }],
          },
        },
      }, 'build'),
    );
    const css = shorten(
      removeUnusedValues(
        filtered.code + source,
        await readValueNames(
          fromFileUrl(new URL('../../../tools/docs-site/fresh-ui/styles.css', import.meta.url)),
        ),
      ),
    );
    await Deno.writeTextFile(join(dir, 'manifest.css'), css);
  }
  const link = (file: string) => `<link rel="stylesheet" href="${base}assets/${file}"/>`;
  return (html, path, slice) => {
    const benchmark = path === join('benchmarks', 'index.html');
    const homePage = path === 'index.html';
    if (homePage && !slice) assertHomeHtml(html);
    if (benchmark) assertBenchmarkHtml(html);
    let out = html;
    for (const sheet of chartSheets) out = out.replace(link(sheet.name), '');
    if (slice) return out.replace(link(docs.name), link('manifest.css'));
    if (path === join('create', 'index.html')) {
      assertBuilderHtml(html);
      const standalone = `<link rel="stylesheet" href="${base}assets/fresh-ui/docs.css">`;
      if (!out.includes(standalone)) throw new Error('Missing builder stylesheet');
      return out.replace(standalone, '').replace(link(docs.name), link('builder.css'));
    }
    return out.replace(
      link(docs.name),
      link(
        benchmark
          ? 'benchmarks.css'
          : homePage || path === join('explore', 'index.html')
          ? 'home.css'
          : path.startsWith(join('architecture', '/'))
          ? 'architecture.css'
          : docs.name,
      ),
    );
  };
}

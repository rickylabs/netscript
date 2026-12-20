import { join } from '@std/path';
import { preprocessCSS, resolveConfig } from 'vite';
import { removeUnusedValues } from './styles.ts';

const THEME = new URL(
  '../../../packages/fresh-ui/registry/theme/presets/netscript.css',
  import.meta.url,
);

/** Fresh collects the server imports of the shared page route into one sheet. Keep its
 * charts on the benchmark page and omit components absent from that static article. */
export async function benchmarkStyles(
  dist: string,
  base: string,
): Promise<(html: string, benchmark: boolean) => string> {
  const dir = join(dist, 'assets');
  const files = Array.from(Deno.readDirSync(dir)).filter((file) => file.name.endsWith('.css'));
  const sheets = await Promise.all(
    files.map(async ({ name }) => ({ name, css: await Deno.readTextFile(join(dir, name)) })),
  );
  const chartSheets = sheets.filter((sheet) => sheet.css.includes('@layer ns-chart.'));
  const charts = chartSheets.find((sheet) => !sheet.name.startsWith('fresh-island__')) ??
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
              if (!decl.prop.startsWith('--ns-chart-')) decl.remove();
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
  const config = await resolveConfig({
    configFile: false,
    css: {
      postcss: {
        plugins: [{
          postcssPlugin: 'docs:benchmark',
          AtRule(rule) {
            if (rule.name === 'scope' && rule.params.includes('data-chart-marks')) rule.remove();
          },
          Rule(rule) {
            rule.selectors = rule.selectors.filter((selector) => {
              if (
                /\.(?:code-|ns-(?:alert|card|surface|file-tree)|docs-(?:tree|related|recoveries|callout|step))/
                  .test(selector)
              ) return false;
              return !/\[data-(?:chart=trend|form=(?!bar\]|bars\]|bump\]|range\])|status=(?!ready))/
                .test(
                  selector,
                );
            });
            if (!rule.selector) rule.remove();
          },
        }],
      },
    },
  }, 'build');
  const layout = await Deno.readTextFile(new URL('../assets/benchmarks.css', import.meta.url));
  const result = await preprocessCSS(
    docs.css + themeTokens.code + charts.css + layout,
    join(dir, 'benchmarks.css'),
    config,
  );
  const output = removeUnusedValues(result.code);
  await Deno.writeTextFile(join(dir, 'benchmarks.css'), output);
  const link = (file: string) => `<link rel="stylesheet" href="${base}assets/${file}"/>`;
  return (html, benchmark) => {
    if (benchmark) {
      for (const [, attr, value] of html.matchAll(/\bdata-(form|status)="([^"]+)"/g)) {
        if (attr === 'form' && !['bar', 'bars', 'bump', 'range'].includes(value)) {
          throw new Error(
            `benchmarks.css strips data-form="${value}"; update benchmark-styles.ts.`,
          );
        }
        if (attr === 'status' && value !== 'ready') {
          throw new Error(
            `benchmarks.css strips data-status="${value}"; update benchmark-styles.ts.`,
          );
        }
      }
    }
    let out = html;
    for (const sheet of chartSheets) out = out.replace(link(sheet.name), '');
    return out.replace(
      link(docs.name),
      link(benchmark ? 'benchmarks.css' : docs.name),
    );
  };
}

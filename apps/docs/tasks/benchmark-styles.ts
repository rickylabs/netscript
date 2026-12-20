import { join } from '@std/path';
import { preprocessCSS, resolveConfig } from 'vite';
import { removeUnusedValues } from './styles.ts';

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
  const charts = sheets.find((sheet) => sheet.css.includes('@layer ns-chart.'));
  const docs = sheets.find((sheet) => sheet.css.includes('.docs-article'));
  if (!charts || !docs) throw new Error('Missing benchmark styles');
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
    docs.css + charts.css + layout,
    join(dir, 'benchmarks.css'),
    config,
  );
  await Deno.writeTextFile(join(dir, 'benchmarks.css'), removeUnusedValues(result.code));
  const link = (file: string) => `<link rel="stylesheet" href="${base}assets/${file}"/>`;
  return (html, benchmark) =>
    html.replace(link(charts.name), '').replace(
      link(docs.name),
      link(benchmark ? 'benchmarks.css' : docs.name),
    );
}

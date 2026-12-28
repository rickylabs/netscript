import { join } from '@std/path';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';

/** Fresh emits identical chart bundle links from SSR and the island on every route.
 * Keep complete sheets. The first plot has its styles in the dashboard's critical CSS.
 * `own` holds the rules of the page for the other plots, which arrive in the same file.
 */
export async function chartAssets(
  dist: string,
  baseUrl: string,
  own: string,
): Promise<(html: string) => string> {
  const assets = join(dist, 'assets');
  const links: string[] = [];
  let css = '';
  for await (const file of Deno.readDir(assets)) {
    if (!file.name.endsWith('.css')) continue;
    const text = await Deno.readTextFile(join(assets, file.name));
    if (!text.startsWith('@layer ns-chart.')) continue;
    if (css && css !== text) throw new Error('Expected identical SSR and island chart sheets');
    css = text;
    // Both entries are byte-identical CSS. Keep one copy at the public lazy-load address.
    await Deno.remove(join(assets, file.name));
    links.push(
      '<link rel="stylesheet" href="' + resolveDocsUrl(baseUrl, '/assets/' + file.name) + '"/>',
    );
  }
  if (!css) throw new Error('Missing dashboard charts');
  await Deno.writeTextFile(join(dist, 'docs-ui/charts.css'), css + own);
  return (html: string) => links.reduce((result, link) => result.replaceAll(link, ''), html);
}

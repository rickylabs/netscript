import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { renderToString } from 'preact-render-to-string';
import { PageContent } from '../components/layout.tsx';
import { compareCopy } from '../content/compare-copies.ts';
import { writeCopy } from '../content/copies.ts';
import { gzipSize } from '../tasks/page-weight.ts';
import { read } from './read-site.ts';

Deno.test('benchmark receipts fit the budget and supply all charts and both copies', async () => {
  const root = new URL('../../../docs/', import.meta.url);
  const bytes = await Deno.readFile(new URL('site/_plan/samples/benchmark-page/data.json', root));
  assert(await gzipSize(bytes) <= 20 * 1024);
  const receipts = JSON.parse(new TextDecoder().decode(bytes));
  const source = await Deno.readTextFile(new URL('content/benchmarks.md', root));
  const site = await read({ 'benchmarks.md': source });
  const page = site.pages[0];
  const html = renderToString(<PageContent site={site} page={page} />);
  const copy = writeCopy(page, site.baseUrl);
  assertEquals(compareCopy(html, copy, site.baseUrl + 'benchmarks/'), []);
  assertEquals(html.match(/data-status="ready"/g)?.length, 26);
  assertEquals(html.match(/<table\b/g)?.length, 27);
  assertEquals(html.match(/<summary>/g)?.length, 26);
  assertEquals(html.match(/data-chart="scatter"/g)?.length, 2);
  assertEquals(html.match(/data-chart="share"/g)?.length, 2);
  assertEquals(html.match(/data-chart="ranking"/g)?.length, 22);
  assertEquals(receipts.runtimes.length, 5);
  assertStringIncludes(copy, '| Bun, compiled | 1069 |');
  assertStringIncludes(copy, '| Deno | 1007 |');
  assert(!/NaN|undefined/.test(copy + html));
  for (const key of ['netscript-next', 'netscript-stable']) {
    const { version } = receipts.series[key];
    for (const output of [html, copy]) {
      assertStringIncludes(output, version);
      assertStringIncludes(output, receipts.labels[key]);
      assertStringIncludes(output, String(receipts.cells['batteries.1'][key].rps));
      assertStringIncludes(output, 'Stampede protection');
      assert(!output.includes('[charts '));
    }
    assert(!html.slice(0, html.indexOf('id="method"')).includes(version));
  }
});

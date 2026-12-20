import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { renderToString } from 'preact-render-to-string';
import { PageContent } from '../components/layout.tsx';
import { compareCopy } from '../content/compare-copies.ts';
import { writeCopy } from '../content/copies.ts';
import {
  assertBenchmarkHtml,
  shouldStripBenchmarkAtRule,
  shouldStripBenchmarkSelector,
} from '../tasks/benchmark-styles-policy.ts';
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

Deno.test('benchmark styles policy strips absent rules while preserving shared :is() rules and guards drift', () => {
  // Preserved shared rules
  assertEquals(
    shouldStripBenchmarkSelector(':is(nav,footer,.docs-folders,.docs-menu__groups) :is(ul,ol)'),
    false,
  );
  assertEquals(
    shouldStripBenchmarkSelector(
      '.ns-plot:where(:not([data-chart=axes])) :is([data-fill],[data-shape],[data-part=needle])',
    ),
    false,
  );
  assertEquals(
    shouldStripBenchmarkSelector(
      '.ns-plot[data-chart=ranking] [data-run]>li :is([data-fill],[data-shape])',
    ),
    false,
  );
  assertEquals(
    shouldStripBenchmarkSelector(
      '.ns-plot[data-chart=share]:is([data-form=bar],[data-form=thin],[data-form=blocks]) [data-part=whole]',
    ),
    false,
  );

  // Stripped absent rules
  assertEquals(shouldStripBenchmarkSelector('.ns-panel__header'), true);
  assertEquals(shouldStripBenchmarkSelector('.ns-inline-notice__body'), true);
  assertEquals(shouldStripBenchmarkSelector(':is(.ns-card__title,.ns-panel__title)'), true);
  assertEquals(shouldStripBenchmarkSelector(':where(.ns-card)[data-interactive=true]'), true);
  assertEquals(shouldStripBenchmarkSelector(':is(.code-block,.code-output):before'), true);
  assertEquals(shouldStripBenchmarkSelector('.docs-diagram'), true);
  assertEquals(shouldStripBenchmarkSelector('.code-block :is(pre, code)'), true);
  assertEquals(shouldStripBenchmarkSelector('.ns-plot [data-shape]'), true);
  assertEquals(shouldStripBenchmarkSelector('.ns-plot [data-shape=arc]'), true);
  assertEquals(shouldStripBenchmarkSelector('.ns-plot:is([data-form=ring],[data-form=arc])'), true);
  assertEquals(shouldStripBenchmarkSelector('.ns-plot[data-status=loading]'), true);
  assertEquals(shouldStripBenchmarkSelector('.ns-plot:not([data-form=ring])'), false);

  assertEquals(
    shouldStripBenchmarkAtRule('scope', '([data-chart-axis=right]) to (:scope [data-chart-axis])'),
    true,
  );
  assertEquals(
    shouldStripBenchmarkAtRule('scope', '([data-chart-grid=dashed]) to (:scope [data-chart-grid])'),
    true,
  );
  assertEquals(shouldStripBenchmarkAtRule('keyframes', 'code-appear'), true);
  assertEquals(shouldStripBenchmarkAtRule('keyframes', 'ns-plot-wait'), true);
  assertEquals(shouldStripBenchmarkAtRule('keyframes', 'ns-plot-grow'), false);

  // HTML drift guards
  assertBenchmarkHtml(
    '<figure class="ns-plot" data-chart="share" data-form="bar" data-status="ready"></figure>',
  );
  assertThrows(
    () => assertBenchmarkHtml('<i data-shape="arc"></i>'),
    Error,
    'data-shape',
  );
  assertThrows(
    () => assertBenchmarkHtml('<div data-chart-grid="dashed"></div>'),
    Error,
    'data-chart-grid',
  );
  assertThrows(
    () => assertBenchmarkHtml('<div class="docs-diagram"></div>'),
    Error,
    '.docs-diagram',
  );
  assertThrows(
    () => assertBenchmarkHtml('<figure data-form="ring" data-status="ready"></figure>'),
    Error,
    'data-form="ring"',
  );
});

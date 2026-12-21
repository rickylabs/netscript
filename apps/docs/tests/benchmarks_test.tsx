import { receipts as data } from '../content/benchmarks.ts';
import {
  cacheLinks,
  comparison,
  cpus,
  defaults,
  family,
  fromUrl,
  groups,
  next,
  ordinal,
  query,
  stable,
} from '../content/benchmark-model.ts';
import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { renderToString } from 'preact-render-to-string';
import { PageContent } from '../components/layout.tsx';
import { compareCopy } from '../content/compare-copies.ts';
import { writeCopy } from '../content/copies.ts';
import {
  assertBenchmarkHtml,
  assertBuilderHtml,
  assertHomeHtml,
  shouldStripBenchmarkAtRule,
  shouldStripBenchmarkSelector,
  shouldStripBuilderSelector,
  shouldStripHomeSelector,
} from '../tasks/benchmark-styles-policy.ts';
import { gzipSize } from '../tasks/page-weight.ts';
import { read } from './read-site.ts';

Deno.test('benchmark ranks use English ordinal suffixes', () => {
  assertEquals(
    [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 111].map(ordinal),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '111th'],
  );
});

Deno.test('benchmark receipts fit the budget and supply all charts and both copies', async () => {
  const root = new URL('../../../docs/', import.meta.url);
  const bytes = await Deno.readFile(new URL('site/_plan/samples/benchmark-page/data.json', root));
  assert(await gzipSize(bytes) <= 20 * 1024);
  const receipts = JSON.parse(new TextDecoder().decode(bytes));
  const source = await Deno.readTextFile(new URL('content/benchmarks.md', root));
  const site = await read({ 'benchmarks.md': source });
  const page = site.pages[0];
  const html = renderToString(<PageContent site={site} page={page} />);
  assertBenchmarkHtml(html);
  const copy = writeCopy(page, site.baseUrl);
  assertEquals(compareCopy(html, copy, site.baseUrl + 'benchmarks/'), []);
  assertEquals(html.match(/data-status="ready"/g)?.length, 15);
  assertEquals(html.match(/<summary aria-label="Table for/g)?.length, 24);
  for (
    const chart of [
      'axes',
      'ranking',
      'rows',
      'share',
      'radar',
      'compare',
      'swarm',
      'flow',
      'scatter',
      'goal',
    ]
  ) assertStringIncludes(html, 'data-chart="' + chart + '"');
  assertStringIncludes(
    copy,
    '| Bun, compiled | 1,069 | 30.1 ms | 4 MiB | 32.1 MiB | 511 ms | 153 MB |',
  );
  for (const n of ['7,777', '4,616', '7,813']) assertStringIncludes(copy, n);
  assert(!/NaN|undefined/.test(copy + html));
  for (const key of ['netscript-next', 'netscript-stable']) {
    const { version } = receipts.series[key];
    for (const output of [html, copy]) {
      assertStringIncludes(output, version);
      assertStringIncludes(output, receipts.labels[key]);
      assertStringIncludes(output, receipts.cells['batteries.2'][key].rps.toLocaleString('en-US'));
      assertStringIncludes(output, 'Stampede protection');
      assert(!output.includes('[charts '));
    }
    assert(!html.slice(0, html.indexOf('id="method"')).includes(version));
  }
});

Deno.test('benchmark styles policy strips absent rules while preserving shared :is() rules and guards drift', () => {
  // Preserved shared rules, quoted delimiters, mixed :has(), and unrelated prefixes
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
      '.ns-plot[data-chart=share]:is([data-form=ring],[data-form=thin],[data-form=blocks]) [data-part=whole]',
    ),
    false,
  );
  assertEquals(shouldStripBenchmarkSelector(':is(.ns-card[title=")"],nav)'), false);
  assertEquals(shouldStripBenchmarkSelector(':has(.ns-card,nav)'), false);
  assertEquals(shouldStripBenchmarkSelector('[title=".ns-card"]'), false);
  assertEquals(shouldStripBenchmarkSelector('.ns-cardinal'), false);
  assertEquals(shouldStripBenchmarkSelector('.ns-card\\:active'), false);
  assertEquals(shouldStripBenchmarkSelector('.ns-card\\3a active'), false);
  assertEquals(shouldStripBenchmarkSelector('.ns-plot:not([data-form=ring])'), false);
  assertEquals(
    shouldStripBenchmarkSelector(':IS(.ns-card,:where(.docs-diagram,main))'),
    false,
  );

  // Stripped absent rules (including nested & uppercase functional pseudos)
  assertEquals(shouldStripBenchmarkSelector('.ns-panel__header'), true);
  assertEquals(shouldStripBenchmarkSelector('.ns-inline-notice__body'), true);
  assertEquals(shouldStripBenchmarkSelector('.ns-alert-dialog'), true);
  assertEquals(shouldStripBenchmarkSelector(':is(.ns-card__title,.ns-panel__title)'), true);
  assertEquals(shouldStripBenchmarkSelector(':where(.ns-card)[data-interactive=true]'), true);
  assertEquals(shouldStripBenchmarkSelector(':IS(.code-block,.code-output):before'), true);
  assertEquals(shouldStripBenchmarkSelector(':has(.ns-card,.docs-diagram)'), true);
  assertEquals(
    shouldStripBenchmarkSelector(':is(:where(.ns-card,.docs-diagram),.ns-panel__body)'),
    true,
  );
  assertEquals(shouldStripBenchmarkSelector('.docs-diagram'), true);
  assertEquals(shouldStripBenchmarkSelector('.code-block :is(pre, code)'), true);
  assertEquals(shouldStripBenchmarkSelector('.ns-plot [data-shape]'), false);
  assertEquals(shouldStripBenchmarkSelector('.ns-plot [data-shape=arc]'), false);
  assertEquals(shouldStripBenchmarkSelector('.ns-plot[data-chart=trend]'), true);
  assertEquals(
    shouldStripBenchmarkSelector('.ns-plot:is([data-form=ring],[data-form=arc])'),
    false,
  );
  assertEquals(shouldStripBenchmarkSelector('.ns-plot[data-status=loading]'), true);

  assertEquals(
    shouldStripBenchmarkAtRule(
      'scope',
      '([data-chart-marks=ticks]) to (:scope [data-chart-marks])',
    ),
    true,
  );
  assertEquals(
    shouldStripBenchmarkAtRule('scope', '([data-chart-axis=right]) to (:scope [data-chart-axis])'),
    true,
  );
  assertEquals(
    shouldStripBenchmarkAtRule('scope', '([data-chart-grid=dashed]) to (:scope [data-chart-grid])'),
    true,
  );
  assertEquals(
    shouldStripBenchmarkAtRule(
      'scope',
      '([data-chart-readout=dark]) to (:scope [data-chart-readout])',
    ),
    true,
  );
  assertEquals(shouldStripBenchmarkAtRule('keyframes', 'code-appear'), true);
  assertEquals(shouldStripBenchmarkAtRule('keyframes', 'ns-plot-wait'), true);
  assertEquals(shouldStripBenchmarkAtRule('keyframes', 'ns-plot-grow'), false);

  // HTML drift guards (including trend, status, alternate attribute quoting, bare data-shape)
  assertBenchmarkHtml(
    '<figure class="ns-plot ns-cardinal ns-card:active" data-chart="share" data-form="ring" data-status="ready"></figure>',
  );
  assertThrows(
    () => assertBenchmarkHtml('<span data-chart="trend" data-form="bars"></span>'),
    Error,
    'data-chart="trend"',
  );
  assertThrows(
    () => assertBenchmarkHtml("<figure data-status = 'loading'></figure>"),
    Error,
    'data-status="loading"',
  );
  assertThrows(
    () => assertBenchmarkHtml('<i data-shape></i>'),
    Error,
    'data-shape',
  );
  assertThrows(
    () => assertBenchmarkHtml("<i data-shape = 'other'></i>"),
    Error,
    'data-shape',
  );
  assertThrows(
    () => assertBenchmarkHtml("<div data-chart-grid = 'dashed'></div>"),
    Error,
    'data-chart-grid',
  );
  assertThrows(
    () => assertBenchmarkHtml('<div data-chart-marks="ticks"></div>'),
    Error,
    'data-chart-marks',
  );
  assertThrows(
    () => assertBenchmarkHtml("<div class = 'docs-diagram'></div>"),
    Error,
    '.docs-diagram',
  );
  assertThrows(
    () => assertBenchmarkHtml("<figure data-form='map' data-status='ready'></figure>"),
    Error,
    'data-form="map"',
  );
});

Deno.test('home styles keep shared navigation, code and drawings and guard omitted components', () => {
  for (
    const selector of [
      '.code-function',
      '.docs-drawing',
      ':is(nav, .docs-contents)',
      '.code-block:not(:has(.code-block__tabs))',
    ]
  ) {
    assertEquals(shouldStripHomeSelector(selector), false);
  }
  for (const name of ['ns-card', 'docs-article', 'docs-contents__groups', 'code-block__tabs']) {
    assert(shouldStripHomeSelector('.' + name));
    assertThrows(() => assertHomeHtml(`<div class="example ${name}">`));
  }
});

Deno.test('builder styles keep the controls, contrast report and navigation', () => {
  for (
    const selector of [
      '.ns-step',
      '.ns-pair-table',
      '.docs-sheet__head',
      ':is(nav, .docs-table)',
      '.ns-builder:not(.docs-body)',
      '[data-shape="density"]',
    ]
  ) {
    assertEquals(shouldStripBuilderSelector(selector), false, selector);
  }
  for (
    const name of [
      'docs-table',
      'docs-figure__title',
      'code-block',
      'ns-component-index',
      'ns-sheet__body',
    ]
  ) {
    assert(shouldStripBuilderSelector('.' + name));
    assertThrows(() => assertBuilderHtml(`<section class="example ${name}">`));
  }
});

Deno.test('home links to the dashboard and the benchmark drawing matches its receipt', async () => {
  const receipts = JSON.parse(
    await Deno.readTextFile(
      new URL('../../../docs/site/_plan/samples/benchmark-page/data.json', import.meta.url),
    ),
  ) as { cells: { 'batteries.4': Record<string, { rps: number; p: number[] }> } };
  const four = receipts.cells['batteries.4'];
  const next = four['netscript-next'];
  const home = await Deno.readTextFile(new URL('../../../docs/content/index.md', import.meta.url));
  assertStringIncludes(home, '[Benchmarks](/benchmarks/)');
  assert(!home.includes('<!-- drawing: benchmark -->'));

  const drawing = JSON.parse(
    await Deno.readTextFile(
      new URL('../../../docs/content/_data/runs/benchmark.json', import.meta.url),
    ),
  ) as { values: readonly { name: string; value: number }[] };
  const drawingMap = new Map(drawing.values.map((entry) => [entry.name, entry.value]));
  assertEquals(drawingMap.get('NetScript-next'), next.rps);
  assertEquals(drawingMap.get('Gin + GORM'), four['go-gin-gorm'].rps);
  assertEquals(drawingMap.get('ASP.NET Core'), four['dotnet-minimal'].rps);
  assertEquals(drawingMap.get('Spring Boot'), four['spring'].rps);
  assertEquals(drawingMap.get('NestJS'), four['nestjs'].rps);
  assertEquals(drawingMap.get('Next.js'), four['nextjs'].rps);
});

Deno.test('every shareable comparison uses one workload, budget and eligible rival', () => {
  assertEquals(groups[family('phoenix')], 'PHP, Python, Ruby, Elixir');
  for (const cpu of cpus) {
    for (const mode of ['batteries', 'raw']) {
      for (const group of groups.keys()) {
        const state = { cpu, group, mode, vs: 'unknown' };
        const m = comparison(data, state);
        assert(m.rivals.includes(m.vs));
        assert(m.ids.includes(next) && m.ids.includes(stable));
        assertEquals(m.metrics.length, mode === 'raw' ? 5 : 8);
        for (const vs of m.rivals) {
          assert(!group || family(vs) === group);
          const chosen = { ...state, vs };
          assertEquals(fromUrl(new URLSearchParams(query(chosen))), chosen);
          assertEquals(comparison(data, chosen).vs, vs);
          assertEquals(cacheLinks(m.cells[vs]), []);
        }
        for (const stack of m.scaled) {
          assertEquals(stack.history[cpus.indexOf(cpu)], stack.rps);
        }
      }
    }
  }
  assertEquals(fromUrl(new URLSearchParams('cpu=8&mode=invalid&group=other')), defaults);
  const m = comparison(data, defaults);
  const links = cacheLinks(m.cells[next]);
  assertEquals(links[0].value + links[1].value, 92387);
  assertEquals(links[2].value, 63087);
  assertEquals(m.rank(next, 0), 3);
});

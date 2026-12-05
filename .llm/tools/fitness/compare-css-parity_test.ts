import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@^1';
import { fromFileUrl } from 'jsr:@std/path@^1';
import {
  compareCssRules,
  CssParseError,
  main,
  parseCssRules,
  parseCssStylesheets,
  readCssSources,
} from './compare-css-parity.ts';

const FIXTURES = new URL('./fixtures/css-parity/', import.meta.url);
const REGISTRY = new URL('../../../packages/fresh-ui/registry/', import.meta.url);

async function fixture(name: string) {
  return parseCssStylesheets(await readCssSources(fromFileUrl(new URL(name, FIXTURES))));
}

async function quietMain(args: readonly string[]): Promise<number> {
  const log = console.log;
  console.log = () => {};
  try {
    return await main(args);
  } finally {
    console.log = log;
  }
}

Deno.test('nesting, selector lists and at-rule contexts flatten to canonical rule keys', () => {
  const model = parseCssRules(`
    .a { color: red; &:hover, &.b { color: blue } > .c { margin: 0 }
      @media (width >= 40rem) { padding: 1px } }
    @layer x { .d .e { gap: 1px } }
    @keyframes spin { from, to { opacity: 1 } }
    @import url("tokens.css") layer(base);
  `);
  assertEquals([...model.keys()], [
    '.a',
    '.a:hover',
    '.a.b',
    '.a > .c',
    '@media (width >= 40rem) { .a',
    '@layer x { .d .e',
    '@keyframes spin { from',
    '@keyframes spin { to',
    '@import url("tokens.css") layer(base)',
  ]);
  assertEquals(model.get('.a:hover')?.get('color'), 'blue');
});

Deno.test('later declarations win within a rule key unless the earlier one is important', () => {
  const model = parseCssRules(
    '.a { color: red !important; gap: 1px } .a { color: blue; gap: 2px }',
  );
  assertEquals(model.get('.a')?.get('color'), 'red !important');
  assertEquals(model.get('.a')?.get('gap'), '2px');
});

Deno.test('formatting, comments and strings with braces do not change the model', () => {
  const before = parseCssRules(".a{content:'{;}';transition:a 1s,b 2s}");
  const after = parseCssRules(".a {\n  /* c */ content: '{;}';\n  transition: a 1s , b 2s;\n}");
  assert(compareCssRules(before, after).equivalent);
});

Deno.test('a nested consolidation of the fixture sheets is equivalent', async () => {
  const report = compareCssRules(await fixture('before'), await fixture('after-equivalent'));
  assertEquals(report.differences, []);
  assert(report.equivalent);
  assertEquals(report.rules, { before: 12, after: 12 });
  assert(report.comparisons > report.rules.before, 'Declarations must be compared, not only keys');
});

Deno.test('regressions are named by kind, rule, property and values', async () => {
  const report = compareCssRules(await fixture('before'), await fixture('after-regressed'));
  assertEquals(report.equivalent, false);
  assertEquals(report.additions, 0);
  assertEquals(report.regressions, 5);
  const named = report.differences.map((entry) => [entry.kind, entry.rule, entry.property]);
  assertEquals(named, [
    ['changed-declaration', '.ns-btn', 'gap'],
    ['changed-declaration', '.ns-btn', 'transition'],
    ['missing-declaration', '.ns-btn:focus-visible', 'outline-offset'],
    ['missing-rule', ".ns-btn[data-size='sm']", undefined],
    ['missing-rule', '@media (prefers-reduced-motion: reduce) { .ns-btn', undefined],
  ]);
});

Deno.test('additions are separated from regressions', async () => {
  const report = compareCssRules(await fixture('before'), await fixture('after-additions'));
  assertEquals(report.regressions, 0);
  assertEquals(report.differences, [{ kind: 'added-rule', rule: ".ns-btn[data-size='lg']" }]);
});

Deno.test('malformed CSS fails with the offending line', () => {
  assertThrows(() => parseCssRules('.a {\n  color: red;\n'), CssParseError, 'Unclosed block');
  assertThrows(() => parseCssRules('.a { color: red }\n}'), CssParseError, 'line 2');
  assertThrows(() => parseCssRules('.a { color }'), CssParseError, 'Malformed declaration');
});

Deno.test('CLI exit codes gate regressions, additions and usage', async () => {
  const path = (name: string) => fromFileUrl(new URL(name, FIXTURES));
  const run = (after: string, ...flags: string[]) =>
    quietMain(['--before', path('before'), '--after', path(after), ...flags]);
  assertEquals(await run('after-equivalent'), 0);
  assertEquals(await run('after-regressed'), 1);
  assertEquals(await run('after-additions'), 1);
  assertEquals(await run('after-additions', '--allow-additions'), 0);
  assertEquals(await run('after-regressed', '--allow-additions'), 1);
  const error = console.error;
  console.error = () => {};
  try {
    assertEquals(await quietMain(['--before', path('before')]), 2);
    assertEquals(await quietMain(['--before', path('before'), '--after', path('missing')]), 2);
  } finally {
    console.error = error;
  }
});

Deno.test('every shipped registry stylesheet parses, and a one-value edit is caught', async () => {
  const sources = await readCssSources(fromFileUrl(REGISTRY));
  assert(sources.length > 80, 'Registry CSS inventory must cover components and presets');
  const model = parseCssStylesheets(sources);
  assert(compareCssRules(model, parseCssStylesheets(sources)).equivalent);
  const button = await Deno.readTextFile(new URL('components/ui/button.css', REGISTRY));
  const edited = button.replace('outline-offset: 2px', 'outline-offset: 3px');
  assert(edited !== button, 'Mutation target must exist in button.css');
  const report = compareCssRules(parseCssRules(button), parseCssRules(edited));
  assertEquals(report.regressions, 1);
  assertEquals(report.differences[0].property, 'outline-offset');
});

/** Compare two inline sheets; the shorthand keeps the regression tests readable. */
function compareInline(before: string, after: string) {
  return compareCssRules(parseCssRules(before), parseCssRules(after));
}

Deno.test('equal-specificity conflicting rules that swap order are not equivalent', () => {
  const report = compareInline(
    '.a { color: red } .b { color: blue }',
    '.b { color: blue } .a { color: red }',
  );
  assertEquals(report.equivalent, false);
  assertEquals(report.regressions, 1);
  assertEquals(report.differences, [{
    kind: 'reordered-declaration',
    rule: '.a',
    property: 'color',
    before: 'precedes .b',
    after: 'follows .b',
  }]);
});

Deno.test('a base rule and its media override that swap order are not equivalent', () => {
  const report = compareInline(
    '.a { color: red } @media (width >= 40rem) { .a { color: blue } }',
    '@media (width >= 40rem) { .a { color: blue } } .a { color: red }',
  );
  assertEquals(report.equivalent, false);
  assertEquals(report.differences.map((entry) => entry.kind), ['reordered-declaration']);
});

Deno.test('cascade layers that swap order are not equivalent, even without shared properties', () => {
  const report = compareInline(
    '@layer base { .x { gap: 1px } } @layer components { .y { margin: 0 } }',
    '@layer components { .y { margin: 0 } } @layer base { .x { gap: 1px } }',
  );
  assertEquals(report.equivalent, false);
  assertEquals(report.differences, [{
    kind: 'reordered-layer',
    rule: '@layer base',
    before: 'precedes components',
    after: 'follows components',
  }]);
  // A layer statement fixes the order before any block appears.
  const statement = compareInline(
    '@layer base, components; @layer components { .y { margin: 0 } } @layer base { .x { gap: 1px } }',
    '@layer components, base; @layer components { .y { margin: 0 } } @layer base { .x { gap: 1px } }',
  );
  assertEquals(statement.equivalent, false);
  assert(statement.differences.some((entry) => entry.kind === 'reordered-layer'));
  assertEquals(parseCssRules('@layer a, b; @layer b { @layer c { .x { gap: 0 } } }').layers, [
    'a',
    'b',
    'b.c',
  ]);
});

Deno.test('reordering rules without a shared property, or across importance, stays equivalent', () => {
  assert(
    compareInline('.a { color: red } .b { gap: 1px }', '.b { gap: 1px } .a { color: red }')
      .equivalent,
  );
  // An important declaration wins over a normal one wherever it sits.
  assert(
    compareInline(
      '.a { color: red !important } .b { color: blue }',
      '.b { color: blue } .a { color: red !important }',
    ).equivalent,
  );
  // Keyframe steps are not ordered by the cascade.
  assert(
    compareInline(
      '@keyframes k { from { opacity: 0 } to { opacity: 1 } }',
      '@keyframes k { to { opacity: 1 } from { opacity: 0 } }',
    ).equivalent,
  );
});

Deno.test('whitespace and commas inside quoted strings are content, not formatting', () => {
  for (
    const [before, after] of [
      ['.a::before { content: "a  b" }', '.a::before { content: "a b" }'],
      ['.a::before { content: "a,b" }', '.a::before { content: "a, b" }'],
      [".a::before { content: 'a ( b' }", ".a::before { content: 'a (b' }"],
      ['.a { font-family: "Open  Sans" }', '.a { font-family: "Open Sans" }'],
      ['[title="a  b"] { color: red }', '[title="a b"] { color: red }'],
      ['@import url("a  b.css");', '@import url("a b.css");'],
    ]
  ) {
    const report = compareInline(before, after);
    assertEquals(report.equivalent, false, `${before} must differ from ${after}`);
    assert(report.regressions > 0, `${before} → ${after} must be a regression`);
  }
  // Formatting outside the quotes still normalizes.
  assert(
    compareInline(
      '.a::before { content: "x  y"   attr(data-n) , "z" }',
      '.a::before{content:"x  y" attr(data-n),"z"}',
    ).equivalent,
  );
});

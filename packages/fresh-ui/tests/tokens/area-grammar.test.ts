import { assert, assertEquals } from '@std/assert';
import {
  BRAND_THEME_END_MARKER,
  BRAND_THEME_START_MARKER,
} from '../../src/tokens/theme/theme-contract.ts';
import { parseGeneratedSelector } from '../../src/tokens/theme/css-syntax.ts';
import { parseGeneratedBlock } from '../../src/tokens/theme/generated-grammar.ts';
import { checkTokensCssContrast } from '../../tokens.ts';

const STUDIO_CLOUD_PATH = new URL(
  '../../registry/theme/presets/studio-cloud.css',
  import.meta.url,
);

Deno.test('generated selector grammar accepts exact sidebar and topbar area selectors', () => {
  const sidebar = parseGeneratedSelector(
    ":root .ns-dashboard:not([data-sidebar-presentation='top']) > .ns-dashboard__sidebar",
  );
  assertEquals(sidebar?.area, 'sidebar');
  assertEquals(sidebar?.isRoot, true);
  assertEquals(
    parseGeneratedSelector(
      ":root .ns-dashboard[data-sidebar-presentation='top'] > .ns-dashboard__sidebar[data-state='open']",
    )?.area,
    'sidebar',
  );

  assertEquals(
    parseGeneratedSelector(
      ":root .ns-dashboard[data-sidebar-presentation='top'] > .ns-dashboard__sidebar[inert]",
    )?.area,
    'sidebar',
  );

  for (
    const selector of [
      ':root .ns-dashboard__topbar',
      ":root .ns-dashboard[data-sidebar-presentation='top']::before",
      ":root .ns-dashboard[data-sidebar-presentation='top'] > .ns-dashboard__sidebar:not([data-state='open']):not([inert])",
      "[data-theme='studio'][data-flavor='cloud'][data-scheme='dark'] .ns-dashboard__topbar",
      "[data-theme='dark'] .ns-dashboard[data-sidebar-presentation='top']::before",
      "[data-scheme='dark']:not([data-theme]) .ns-dashboard[data-sidebar-presentation='top'] > .ns-dashboard__sidebar:not([data-state='open']):not([inert])",
    ]
  ) {
    const parsed = parseGeneratedSelector(selector);
    assertEquals(parsed?.area, 'topbar', selector);
  }
});

Deno.test('generated selector grammar refuses near-miss area selectors and disallowed declarations', () => {
  for (
    const bad of [
      '.ns-dashboard__topbar',
      ':root .ns-dashboard__sidebar',
      ':root .ns-dashboard__topbar.active',
      ':root .ns-dashboard__main',
      ':root  .ns-dashboard__topbar',
      ":root .ns-dashboard:not([data-sidebar-presentation='top']) .ns-dashboard__sidebar",
      ":root .ns-dashboard__sidebar > .ns-dashboard:not([data-sidebar-presentation='top'])",
      ":root .ns-dashboard[data-sidebar-presentation='top']::after",
      ':root .ns-dashboard[data-sidebar-presentation="top"]::before',
      ":root .ns-dashboard[data-sidebar-presentation='collapsed'] > .ns-dashboard__sidebar",
      "[data-theme='unknown'] .ns-dashboard__topbar",
      ':root .ns-dashboard__topbar, :root',
    ]
  ) {
    assertEquals(parseGeneratedSelector(bad), undefined, bad);
  }

  // Mixing root and area, or sidebar and topbar, in one rule header is refused.
  const mixedRoot = parseGeneratedBlock(
    ':root, :root .ns-dashboard__topbar {\n  --ns-bg: #111111;\n}',
    1,
    'strict',
  );
  assert(mixedRoot.violations.length > 0, 'mixed root/area must fail');

  const mixedAreas = parseGeneratedBlock(
    ":root .ns-dashboard:not([data-sidebar-presentation='top']) > .ns-dashboard__sidebar,\n:root .ns-dashboard__topbar {\n  --ns-bg: #111111;\n}",
    1,
    'strict',
  );
  assert(mixedAreas.violations.length > 0, 'mixed sidebar/topbar must fail');

  // `color: var(--ns-fg)` is accepted only in an area rule; other `color` values and extra declarations are refused.
  const areaValid = parseGeneratedBlock(
    ':root .ns-dashboard__topbar {\n  color-scheme: dark;\n  color: var(--ns-fg);\n  --ns-topbar-bg: #111830;\n}',
    1,
    'strict',
  );
  assertEquals(areaValid.violations, []);
  assertEquals(areaValid.rules.length, 1);
  assertEquals(areaValid.rules[0].area, 'topbar');

  const rootColor = parseGeneratedBlock(
    ':root {\n  color: var(--ns-fg);\n  --ns-bg: #ffffff;\n}',
    1,
    'strict',
  );
  assert(rootColor.violations.length > 0, 'color: var(--ns-fg) on :root must be refused');

  const areaLiteralColor = parseGeneratedBlock(
    ':root .ns-dashboard__topbar {\n  color: #ffffff;\n}',
    1,
    'strict',
  );
  assert(areaLiteralColor.violations.length > 0, 'color: #ffffff in area rule must be refused');

  const areaExtraDecl = parseGeneratedBlock(
    ':root .ns-dashboard__topbar {\n  color: var(--ns-fg);\n  background: #000000;\n}',
    1,
    'strict',
  );
  assert(areaExtraDecl.violations.length > 0, 'extra declaration in area rule must be refused');
});

Deno.test('contrast check evaluates areas as overlays and catches stale inherited var() roles', async () => {
  const css = await Deno.readTextFile(STUDIO_CLOUD_PATH);
  const baseline = checkTokensCssContrast(css, { preset: 'studio-cloud' });
  assertEquals(baseline.failures, []);
  assert(baseline.results.every((row) => row.area === undefined));

  // Override bg/card/fg to dark in the sidebar WITHOUT re-declaring --ns-card-fg (which is
  // `var(--ns-fg)` on :root). Real CSS inherits :root's computed light-mode --ns-card-fg (#0f172a),
  // so card-fg/card must fail in light mode inside the sidebar area.
  const brokenArea = `${css.trimEnd()}\n\n${BRAND_THEME_START_MARKER}\n\n` +
    ":root .ns-dashboard:not([data-sidebar-presentation='top']) > .ns-dashboard__sidebar {\n" +
    '  color-scheme: dark;\n' +
    '  color: var(--ns-fg);\n' +
    '  --ns-bg: #111830;\n' +
    '  --ns-surface: #1a2340;\n' +
    '  --ns-card: #1a2340;\n' +
    '  --ns-fg: #f8fafc;\n' +
    '  --ns-muted-fg: #cbd5e1;\n' +
    '  --ns-ring: #60a5fa;\n' +
    '}\n\n' +
    `${BRAND_THEME_END_MARKER}\n`;

  const report = checkTokensCssContrast(brokenArea, { preset: 'studio-cloud' });
  const rootResults = report.results.filter((row) => row.area === undefined);
  assertEquals(rootResults, baseline.results, 'root results must stay identical and in order');
  const sidebarCardFailure = report.failures.find((row) =>
    row.area === 'sidebar' && row.scheme === 'light' && row.pair === 'card-fg/card'
  );
  assert(sidebarCardFailure, 'expected card-fg/card failure in sidebar when --ns-card-fg is stale');
});

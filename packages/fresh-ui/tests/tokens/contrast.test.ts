import { assertAlmostEquals, assertEquals, assertThrows } from '@std/assert';
import { tokenContrastColor } from '../../src/tokens/adapters/contrast-color.ts';
import {
  assertTokenContrast,
  evaluateTokenContrast,
} from '../../src/tokens/domain/check-token-contrast.ts';
import type {
  TokenContrastCoverage,
  TokenContrastExclusion,
} from '../../src/tokens/domain/contrast-contract.ts';
import { INACTIVE_COMPONENT_CONTRAST } from '../../src/tokens/domain/contrast-contract.ts';
import type { BuiltToken, TokenContextOutput } from '../../src/tokens/domain/token-output.ts';
import { tokenPreset } from '../../src/tokens/domain/token-presets.ts';

const coverage: TokenContrastCoverage = {
  decorativeRoles: {},
  pairs: [
    { id: 'fg/bg', foreground: 'fg', background: ['bg'], minimum: 4.5 },
    ...['ring', 'input-border', 'border-control'].map((foreground) => ({
      id: `${foreground}/bg`,
      foreground,
      background: ['bg'],
      minimum: 3 as const,
    })),
  ],
};

function context(foreground = '#000000'): TokenContextOutput {
  const token = (name: string, value: string): BuiltToken => ({
    type: 'color',
    value,
    cssVar: `--ns-${name}`,
    path: ['semantic', name],
    resolved: value,
  });
  return {
    preset: tokenPreset('ns-one'),
    scheme: 'light',
    requestedDensity: 'comfortable',
    tokens: Object.fromEntries(
      ['fg', 'bg', 'ring', 'input-border', 'border-control'].map((
        name,
      ) => [name, token(name, name === 'bg' ? '#ffffff' : name === 'fg' ? foreground : '#000000')]),
    ),
  };
}

function inactiveFixture(value = '#ffffff'): {
  context: TokenContextOutput;
  coverage: TokenContrastCoverage;
} {
  const base = context();
  const names = ['state-disabled-fg', 'control-text-disabled'];
  return {
    context: {
      ...base,
      tokens: {
        ...base.tokens,
        'state-disabled-container': { ...base.tokens.bg, cssVar: '--ns-state-disabled-container' },
        ...Object.fromEntries(names.map((name) => [name, {
          ...base.tokens.fg,
          cssVar: `--ns-${name}`,
          resolved: value,
        }])),
      },
    },
    coverage: {
      ...coverage,
      pairs: [
        ...coverage.pairs,
        ...names.map((foreground) => ({
          id: `${foreground}/state-disabled-container`,
          foreground,
          background: ['state-disabled-container'],
          minimum: 4.5 as const,
          exemption: INACTIVE_COMPONENT_CONTRAST.exemption,
        })),
      ],
    },
  };
}

Deno.test('explicit inactive uses remain measured at passing and failing ratios without exclusions', () => {
  for (const [value, ratio] of [['#ffffff', 1], ['#000000', 21]] as const) {
    const fixture = inactiveFixture(value);
    const report = evaluateTokenContrast(
      [fixture.context],
      fixture.coverage,
      [],
      tokenContrastColor,
    );
    assertEquals(report.checks, 6);
    assertEquals(report.exempt.length, 2);
    assertEquals(report.failures, []);
    assertEquals(report.excluded, []);
    for (const result of report.exempt) {
      assertEquals(result.ratio, ratio);
      assertEquals(result.exemption, INACTIVE_COMPONENT_CONTRAST.exemption);
      assertEquals(result.criterion, INACTIVE_COMPONENT_CONTRAST.criterion);
      assertEquals(result.reason, INACTIVE_COMPONENT_CONTRAST.reason);
    }
    assertTokenContrast(report);
  }
  const fixture = inactiveFixture();
  const unannotated = {
    ...fixture.coverage,
    pairs: fixture.coverage.pairs.map((pair) => ({ ...pair, exemption: undefined })),
  };
  const failing = evaluateTokenContrast([fixture.context], unannotated, [], tokenContrastColor);
  assertEquals(failing.failures.length, 2);
  assertEquals(failing.exempt, []);
  const exclusion: TokenContrastExclusion = {
    ...failing.failures[0],
    source: 'Test fixture',
    reason: 'An obsolete exclusion must not also accept an exempt use.',
  };
  assertThrows(
    () =>
      evaluateTokenContrast([fixture.context], fixture.coverage, [exclusion], tokenContrastColor),
    Error,
    'Stale or unused contrast exclusion',
  );
});

Deno.test('inactive annotations reject active and non-text roles, malformed markers and stale scope', () => {
  const fixture = inactiveFixture();
  for (const foreground of ['fg', 'ring', 'state-disabled-container']) {
    const annotated = {
      ...fixture.coverage,
      pairs: [...fixture.coverage.pairs, {
        id: `invalid/${foreground}`,
        foreground,
        background: ['state-disabled-container'],
        minimum: 4.5 as const,
        exemption: INACTIVE_COMPONENT_CONTRAST.exemption,
      }],
    };
    assertThrows(
      () => evaluateTokenContrast([fixture.context], annotated, [], tokenContrastColor),
      Error,
      'Invalid inactive text contrast exemption',
    );
  }
  for (const changed of [{ exemption: 'unknown' }, { minimum: 3 }, { schemes: ['dark'] }]) {
    const malformed = structuredClone(fixture.coverage);
    Object.assign(malformed.pairs.at(-1)!, changed);
    assertThrows(
      () => evaluateTokenContrast([fixture.context], malformed, [], tokenContrastColor),
      Error,
      'minimum' in changed ? 'Invalid inactive text contrast exemption' : 'contrast exemption',
    );
  }
  // An active foreground remains subject to AA even when its background is disabled.
  const active = {
    ...fixture.coverage,
    pairs: [...fixture.coverage.pairs, {
      id: 'active-on-disabled',
      foreground: 'fg',
      background: ['state-disabled-container'],
      minimum: 4.5 as const,
    }],
  };
  const bad = {
    ...fixture.context,
    tokens: {
      ...fixture.context.tokens,
      fg: { ...fixture.context.tokens.fg, resolved: '#ffffff' },
    },
  };
  const report = evaluateTokenContrast([bad], active, [], tokenContrastColor);
  assertEquals(report.exempt.length, 2);
  assertEquals(report.failures.map((row) => row.pair), ['fg/bg', 'active-on-disabled']);
  assertThrows(() => assertTokenContrast(report), Error, 'WCAG AA contrast failed');
});

Deno.test('contrast uses WCAG AA math and source-over alpha on nested surfaces', () => {
  assertEquals(tokenContrastColor.measure('#000000', ['#ffffff'], '#ffffff').ratio, 21);
  const halfBlack = { colorSpace: 'oklch', components: [0, 0, 0], alpha: 0.5, hex: '#000000' };
  const halfWhite = { colorSpace: 'oklch', components: [1, 0, 0], alpha: 0.5, hex: '#ffffff' };
  const text = tokenContrastColor.measure(halfBlack, ['#ffffff'], '#ffffff');
  assertEquals(text.foreground, '#808080');
  assertAlmostEquals(text.ratio, 3.976653024912438, 1e-10);
  const layered = tokenContrastColor.measure(halfWhite, [halfBlack], '#ffffff');
  assertEquals(layered.background, '#808080');
  assertEquals(layered.foreground, '#bfbfbf');
  assertThrows(
    () => tokenContrastColor.measure('#000000', ['#ffffff'], halfWhite),
    Error,
    'opaque preset ground',
  );
});

Deno.test('contrast gate goes red on a seeded AA violation and accepts only its exact exclusion', () => {
  const good = evaluateTokenContrast([context()], coverage, [], tokenContrastColor);
  assertEquals(good.checks, 4);
  assertTokenContrast(good);
  const bad = evaluateTokenContrast([context('#ffffff')], coverage, [], tokenContrastColor);
  assertEquals(bad.failures.length, 1);
  assertEquals(bad.failures[0].ratio, 1);
  assertThrows(() => assertTokenContrast(bad), Error, 'WCAG AA contrast failed');
  const exclusion: TokenContrastExclusion = {
    ...bad.failures[0],
    source: 'Deliberate test fixture',
    reason: 'Prove an exact exclusion cannot hide a different failure.',
  };
  const accepted = evaluateTokenContrast(
    [context('#ffffff')],
    coverage,
    [exclusion],
    tokenContrastColor,
  );
  assertEquals(accepted.excluded.length, 1);
  assertTokenContrast(accepted);
  for (
    const changed of [{ ...exclusion, ratio: 1.1 }, { ...exclusion, foreground: '#eeeeee' }, {
      ...exclusion,
      minimum: 3,
    }]
  ) {
    assertThrows(
      () => evaluateTokenContrast([context('#ffffff')], coverage, [changed], tokenContrastColor),
      Error,
      'Stale or unused',
    );
  }
  assertThrows(
    () => evaluateTokenContrast([context()], coverage, [exclusion], tokenContrastColor),
    Error,
    'Stale or unused',
  );
});

Deno.test('coverage rejects missing foregrounds, backgrounds, focus checks and weakened text thresholds', () => {
  const base = context();
  const missingText = {
    ...coverage,
    pairs: coverage.pairs.filter((pair) => pair.foreground !== 'fg'),
  };
  assertThrows(
    () => evaluateTokenContrast([base], missingText, [], tokenContrastColor),
    Error,
    'Unpaired foreground',
  );
  const missingFocus = {
    ...coverage,
    pairs: coverage.pairs.filter((pair) => pair.foreground !== 'ring'),
  };
  assertThrows(
    () => evaluateTokenContrast([base], missingFocus, [], tokenContrastColor),
    Error,
    'Missing control/focus',
  );
  const weakened = {
    ...coverage,
    pairs: coverage.pairs.map((pair) =>
      pair.foreground === 'fg' ? { ...pair, minimum: 3 as const } : pair
    ),
  };
  assertThrows(
    () => evaluateTokenContrast([base], weakened, [], tokenContrastColor),
    Error,
    'Text contrast threshold',
  );
  const extra = {
    ...base,
    tokens: { ...base.tokens, 'new-bg': { ...base.tokens.bg, cssVar: '--ns-new-bg' } },
  };
  assertThrows(
    () => evaluateTokenContrast([extra], coverage, [], tokenContrastColor),
    Error,
    'Unpaired background',
  );
  assertThrows(
    () => evaluateTokenContrast([], coverage, [], tokenContrastColor),
    Error,
    'No contrast contexts',
  );
});

Deno.test('scheme filters reject malformed applicability and never measure the opposite source scheme', () => {
  for (const schemes of [[], ['invalid'], ['light', 'light']]) {
    const malformed = structuredClone(coverage);
    Object.assign(malformed.pairs[0], { schemes });
    assertThrows(
      () => evaluateTokenContrast([context()], malformed, [], tokenContrastColor),
      Error,
      'contrast schemes',
    );
  }
  const darkOnly: TokenContrastCoverage = {
    ...coverage,
    pairs: [...coverage.pairs, {
      id: 'dark-only-failure',
      foreground: 'bg',
      background: ['bg'],
      minimum: 3,
      schemes: ['dark'],
    }],
  };
  assertEquals(
    evaluateTokenContrast([context()], darkOnly, [], tokenContrastColor).failures.length,
    0,
  );
  const dark = { ...context(), scheme: 'dark' as const };
  assertEquals(evaluateTokenContrast([dark], darkOnly, [], tokenContrastColor).failures.length, 1);
});

Deno.test('chart and syntax coverage cannot disappear or weaken behind generic name heuristics', () => {
  for (const name of ['chart-1', 'chart-l-1', 'code-syntax-comment']) {
    const base = context();
    const extra = {
      ...base,
      tokens: {
        ...base.tokens,
        [name]: { ...base.tokens.fg, cssVar: `--ns-${name}` },
        'code-bg': { ...base.tokens.bg, cssVar: '--ns-code-bg' },
        card: { ...base.tokens.bg, cssVar: '--ns-card' },
        'card-bg': { ...base.tokens.bg, cssVar: '--ns-card-bg' },
      },
    };
    const chart = name.startsWith('chart-');
    const pairs = (chart ? ['bg', 'card-bg', 'card'] : ['code-bg']).map((background) => ({
      id: `${name}/${background}`,
      foreground: name,
      background: [background],
      minimum: chart ? 3 as const : 4.5 as const,
    }));
    const complete: TokenContrastCoverage = {
      ...coverage,
      pairs: [
        ...coverage.pairs,
        { id: 'ring/card', foreground: 'ring', background: ['card'], minimum: 3 },
        { id: 'fg/code-bg', foreground: 'fg', background: ['code-bg'], minimum: 4.5 },
        { id: 'fg/card-bg', foreground: 'fg', background: ['card-bg'], minimum: 4.5 },
        ...pairs,
      ],
    };
    assertTokenContrast(evaluateTokenContrast([extra], complete, [], tokenContrastColor));
    const exempted = structuredClone(complete);
    Object.assign(exempted.pairs.find((pair) => pair.foreground === name)!, {
      exemption: INACTIVE_COMPONENT_CONTRAST.exemption,
    });
    assertThrows(
      () => evaluateTokenContrast([extra], exempted, [], tokenContrastColor),
      Error,
      'Invalid inactive text contrast exemption',
    );
    for (const pair of pairs) {
      const removed = {
        ...complete,
        pairs: complete.pairs.filter((candidate) => candidate.id !== pair.id),
      };
      assertThrows(
        () => evaluateTokenContrast([extra], removed, [], tokenContrastColor),
        Error,
        `Missing ${chart ? 'chart' : 'syntax'} contrast coverage`,
      );
    }
    const weakened = {
      ...complete,
      pairs: complete.pairs.map((pair) =>
        pair.foreground === name ? { ...pair, minimum: chart ? 4.5 as const : 3 as const } : pair
      ),
    };
    assertThrows(() => evaluateTokenContrast([extra], weakened, [], tokenContrastColor));
  }
});

Deno.test('owning language chart surfaces and Studio intermediates cannot be omitted', () => {
  const packs: Readonly<Record<string, readonly string[]>> = {
    cupertino: [
      'cupertino-surface-bg',
      'cupertino-surface-card',
      'cupertino-surface-raised',
      'cupertino-surface-well',
    ],
    liquid: [
      'liquid-surface-bg',
      'liquid-surface-card',
      'liquid-surface-raised',
      'liquid-surface-well',
      'liquid-surface-zebra',
    ],
    fluent: ['fluent-solid-base'],
    'studio-utility': [],
  };
  for (const [preset, extra] of Object.entries(packs)) {
    const base = context();
    const foreground = preset === 'studio-utility' ? 'studio-chart-l-1' : 'chart-1';
    const backgrounds = ['bg', 'card-bg', 'card', ...extra];
    const candidate = {
      ...base,
      preset: tokenPreset(preset),
      tokens: {
        ...base.tokens,
        [foreground]: { ...base.tokens.fg, cssVar: `--ns-${foreground}` },
        ...Object.fromEntries(
          backgrounds.map((name) => [name, { ...base.tokens.bg, cssVar: `--ns-${name}` }]),
        ),
      },
    };
    const chartPairs = backgrounds.map((name) => ({
      id: `${foreground}/${name}`,
      foreground,
      background: [name],
      minimum: 3 as const,
    }));
    const complete = {
      ...coverage,
      pairs: [
        ...coverage.pairs,
        { id: 'ring/card', foreground: 'ring', background: ['card'], minimum: 3 as const },
        ...chartPairs,
      ],
    };
    assertTokenContrast(evaluateTokenContrast([candidate], complete, [], tokenContrastColor));
    for (const pair of chartPairs) {
      assertThrows(
        () =>
          evaluateTokenContrast(
            [candidate],
            { ...complete, pairs: complete.pairs.filter((entry) => entry.id !== pair.id) },
            [],
            tokenContrastColor,
          ),
        Error,
        'Missing chart contrast coverage',
      );
    }
    const weakened = structuredClone(complete);
    Object.assign(weakened.pairs.at(-1)!, { minimum: 2 });
    assertThrows(
      () => evaluateTokenContrast([candidate], weakened, [], tokenContrastColor),
      Error,
      'Invalid contrast pair',
    );
  }
});

Deno.test('focus ring coverage requires both bg and surface (and card) whenever declared', () => {
  const base = context();
  const withSurfaces: TokenContextOutput = {
    ...base,
    tokens: {
      ...base.tokens,
      surface: { ...base.tokens.bg, cssVar: '--ns-surface' },
      card: { ...base.tokens.bg, cssVar: '--ns-card' },
    },
  };
  const complete: TokenContrastCoverage = {
    ...coverage,
    pairs: [
      ...coverage.pairs,
      { id: 'ring/surface', foreground: 'ring', background: ['surface'], minimum: 3 },
      { id: 'ring/card', foreground: 'ring', background: ['card'], minimum: 3 },
    ],
  };
  assertTokenContrast(evaluateTokenContrast([withSurfaces], complete, [], tokenContrastColor));
  for (const missing of ['ring/bg', 'ring/surface', 'ring/card']) {
    const incomplete: TokenContrastCoverage = {
      ...complete,
      pairs: complete.pairs.filter((pair) => pair.id !== missing),
    };
    assertThrows(
      () => evaluateTokenContrast([withSurfaces], incomplete, [], tokenContrastColor),
      Error,
      'Missing focus ring contrast coverage',
    );
  }
});

Deno.test('all 24 shipped presets pass CSS *-fg (>= 4.5:1) and focus ring (>= 3:1) contrast in Light and Dark', async () => {
  const {
    TOKEN_PRESETS,
    assertTokensCssContrast,
    checkTokensCssContrast,
  } = await import('../../tokens.ts');
  for (const preset of TOKEN_PRESETS) {
    const css = await Deno.readTextFile(
      new URL(`../../registry/theme/presets/${preset.id}.css`, import.meta.url),
    );
    const report = checkTokensCssContrast(css);
    assertEquals(report.checks >= 90, true, `${preset.id} checked ${report.checks}`);
    assertEquals(report.failures, [], `${preset.id} CSS contrast failures`);
    assertTokensCssContrast(report);
    for (const scheme of ['light', 'dark'] as const) {
      for (const pair of ['primary-fg/primary', 'ring/bg', 'ring/surface', 'ring/card']) {
        assertEquals(
          report.results.some((row) => row.scheme === scheme && row.pair === pair && row.passed),
          true,
          `${preset.id}/${scheme} missing passing ${pair}`,
        );
      }
    }
  }
});

let studioCssFixture: string | undefined;
async function loadStudioCss(): Promise<string> {
  studioCssFixture ??= await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );
  return studioCssFixture;
}

Deno.test('CSS contrast checker rejects failing *-fg (< 4.5:1) and ring (< 3:1) in Light or Dark', async () => {
  const { assertTokensCssContrast, checkTokensCssContrast } = await import('../../tokens.ts');
  const studioCss = await loadStudioCss();

  const badFgLight =
    `${studioCss}\n:root,\n[data-theme='studio'][data-flavor='utility']:not([data-scheme='dark']) {\n  --ns-primary: #2563eb;\n  --ns-primary-fg: #3b82f6;\n}\n`;
  const fgReport = checkTokensCssContrast(badFgLight);
  assertEquals(
    fgReport.failures.some((row) => row.scheme === 'light' && row.pair === 'primary-fg/primary'),
    true,
  );
  assertThrows(() => assertTokensCssContrast(fgReport), Error, 'primary-fg');

  const badRingDark =
    `${studioCss}\n[data-theme='studio'][data-flavor='utility'][data-scheme='dark'] {\n  --ns-ring: #1e1e21;\n}\n`;
  const ringReport = checkTokensCssContrast(badRingDark);
  assertEquals(
    ringReport.failures.some((row) => row.scheme === 'dark' && row.pair === 'ring/bg'),
    true,
  );
  assertEquals(
    ringReport.failures.some((row) => row.scheme === 'dark' && row.pair === 'ring/surface'),
    true,
  );
  assertThrows(() => assertTokensCssContrast(ringReport), Error, '--ns-ring');
});

Deno.test('CSS contrast checker enforces strict generated-block grammar, preamble rules, and @supports matrix', async () => {
  const { assertTokensCssContrast, checkTokensCssContrast } = await import('../../tokens.ts');
  const { MANAGED_TOKENS_END_MARKER, MANAGED_TOKENS_START_MARKER } = await import(
    '../../src/tokens/theme/theme-contract.ts'
  );
  const studioCss = await loadStudioCss();
  const lightSel = "[data-theme='studio'][data-flavor='utility']:not([data-scheme='dark'])";

  // Valid @charset and comment preamble before managed block passes cleanly.
  const validManaged =
    `@charset "UTF-8";\n/* app banner */\n${MANAGED_TOKENS_START_MARKER}\n${studioCss.trimEnd()}\n${MANAGED_TOKENS_END_MARKER}\n`;
  assertEquals(checkTokensCssContrast(validManaged).failures, []);

  // Any atom outside NetScript's generated grammar inside a marked block fails closed.
  const tamperedManagedCases: readonly { readonly name: string; readonly extra: string }[] = [
    {
      name: 'light-dark()',
      extra: `${lightSel} { --ns-primary-fg: light-dark(#fcfcfc, #3a3a3a); }`,
    },
    {
      name: 'var() fallback',
      extra: `${lightSel} { --ns-primary-fg: var(--ns-missing, #eeeeee); }`,
    },
    { name: 'non---ns var()', extra: `${lightSel} { --ns-primary-fg: var(--brand-ink); }` },
    { name: '!important', extra: `${lightSel} { --ns-primary-fg: #ffffff !important; }` },
    { name: 'backslash escape', extra: `${lightSel} { --ns-primary-f\\67: #ffffff; }` },
    { name: 'unbalanced paren', extra: `${lightSel} { --ns-primary-fg: rgb(252 252 252)); }` },
    {
      name: 'unsupported @media',
      extra: `@media (min-width: 1px) { ${lightSel} { --ns-ring: #000000; } }`,
    },
    { name: 'non-generated selector', extra: `body { --ns-primary-fg: #ffffff; }` },
    { name: 'nested rule', extra: `${lightSel} { & { --ns-primary-fg: #ffffff; } }` },
  ];
  for (const item of tamperedManagedCases) {
    const css =
      `${MANAGED_TOKENS_START_MARKER}\n${studioCss.trimEnd()}\n${item.extra}\n${MANAGED_TOKENS_END_MARKER}\n`;
    const report = checkTokensCssContrast(css);
    assertEquals(
      report.failures.some((row) => (row.reason ?? '').includes('cannot verify')),
      true,
      `Tampered generated block "${item.name}" must report "cannot verify"; got ${
        JSON.stringify(report.failures)
      }`,
    );
    assertThrows(() => assertTokensCssContrast(report), Error, 'cannot verify');
  }

  // Relative color syntax inside a syntactically valid generated rule fails closed with "cannot resolve".
  const relativeRgb = checkTokensCssContrast(
    `${studioCss}\n${lightSel} {\n  --ns-primary: #ffffff;\n  --ns-primary-fg: rgb(from #ffffff r g b / 0.9);\n}\n`,
  );
  assertEquals(
    relativeRgb.failures.some((row) =>
      row.scheme === 'light' && row.pair === 'primary-fg/primary' &&
      (row.reason ?? '').includes('cannot resolve') &&
      (row.reason ?? '').includes('--ns-primary-fg')
    ),
    true,
  );
  assertThrows(() => assertTokensCssContrast(relativeRgb), Error, 'cannot resolve');

  // Full @supports matrix: a failing base value cannot be masked by a passing @supports oklch override.
  const baseFailMaskedBySupports =
    `${studioCss}\n${lightSel} {\n  --ns-primary-fg: #3a3a3a;\n}\n@supports (color: oklch(50% 0.1 120)) {\n  ${lightSel} {\n    --ns-primary-fg: oklch(99% 0 0);\n  }\n}\n`;
  const matrixReport = checkTokensCssContrast(baseFailMaskedBySupports);
  assertEquals(
    matrixReport.failures.some((row) =>
      row.scheme === 'light' && row.pair === 'primary-fg/primary'
    ),
    true,
  );
  assertEquals(matrixReport.passed + matrixReport.failures.length, matrixReport.checks);
});

Deno.test('CSS contrast checker closes all P2-A bypass shapes, app-region lexical conflicts, and P2-B decoy without false positives', async () => {
  const { assertTokensCssContrast, checkTokensCssContrast } = await import('../../tokens.ts');
  const studioCss = await loadStudioCss();
  const L = "[data-theme='studio'][data-flavor='utility']:not([data-scheme='dark'])";
  const D = "[data-theme='studio'][data-flavor='utility'][data-scheme='dark']";
  const FAIL_L = `${L} {\n  --ns-primary-fg: #3a3a3a;\n}`;

  // All P2-A shapes from the adversarial review matrix must fail (either exact contrast or cannot verify).
  const p2aCases: readonly {
    readonly name: string;
    readonly css: string;
    readonly expectText?: string;
  }[] = [
    {
      name: 'R3-01 :not() paren inside quoted attribute value',
      css:
        `${studioCss}\n:root:not([data-scheme=')']):not([data-flavor=')']):not([data-theme=')']) { --ns-primary-fg: #3a3a3a; }\n`,
      expectText: 'cannot verify',
    },
    {
      name: 'R3-02 empty attribute value mask',
      css: `${studioCss}\n${FAIL_L}\n:root${L}[data-theme=''] { --ns-primary-fg: #fcfcfc; }\n`,
    },
    {
      name: 'R3-03 mixed quote mask',
      css: `${studioCss}\n${FAIL_L}\n:root${L}[data-theme="it's"] { --ns-primary-fg: #fcfcfc; }\n`,
    },
    {
      name: 'R3-04 false @supports mask',
      css:
        `${studioCss}\n${FAIL_L}\n@supports (x-not-a-property: 1) { ${L} { --ns-primary-fg: #fcfcfc; } }\n`,
    },
    {
      name: 'R3-05 @supports missing spaces around and',
      css:
        `${studioCss}\n${FAIL_L}\n@supports (color: red)and(color: blue) { ${L} { --ns-primary-fg: #fcfcfc; } }\n`,
    },
    {
      name: 'R3-06 @media prefers-color-scheme: light overriding explicit dark',
      css:
        `${studioCss}\n@media (prefers-color-scheme: light) { :root[data-theme='studio'][data-flavor='utility'] { --ns-bg: #ffffff; } }\n`,
      expectText: 'cannot verify',
    },
    {
      name: 'R3-07 @media prefers-color-scheme: dark overriding explicit light',
      css:
        `${studioCss}\n@media (prefers-color-scheme: dark) { :root[data-theme='studio'][data-flavor='utility'] { --ns-bg: #111111; } }\n`,
      expectText: 'cannot verify',
    },
    {
      name: 'R3-12 leading @import before generated block',
      css: `@import url('evil.css');\n${studioCss}`,
      expectText: 'cannot verify',
    },
    {
      name: 'R3-14 duplicate declaration with unbalanced paren',
      css: `${studioCss}\n${L} { --ns-primary-fg: #3a3a3a; --ns-primary-fg: rgb(252 252 252)); }\n`,
      expectText: 'cannot verify',
    },
    {
      name: 'R3-16 stray top-level semicolon prelude',
      css: `${studioCss}\n${FAIL_L}\nx; :root${L}[data-theme] { --ns-primary-fg: #fcfcfc; }\n`,
    },
    {
      name: 'R3-26 color-scheme: light dark + light-dark()',
      css:
        `${studioCss}\n${L} { color-scheme: light dark; --ns-primary-fg: light-dark(#fcfcfc, #3a3a3a); }\n`,
      expectText: 'cannot verify',
    },
    {
      name: 'R3-31 stray semicolon after closing brace',
      css: `${studioCss}\n${FAIL_L};\n${L} { --ns-primary-fg: #fcfcfc; }\n`,
    },
    {
      name: 'R3-34 @supports display-p3 false conjunction mask',
      css:
        `${studioCss}\n${FAIL_L}\n@supports (color: color(display-p3 1 1 1)) and (x-foo: 1) { ${L} { --ns-primary-fg: #fcfcfc; } }\n`,
    },
    {
      name: 'R3-36 leading @namespace before generated block',
      css: `@namespace url(http://www.w3.org/2000/svg);\n${studioCss}`,
      expectText: 'cannot verify',
    },
  ];
  for (const item of p2aCases) {
    const report = checkTokensCssContrast(item.css);
    assertEquals(
      report.failures.length > 0,
      true,
      `P2-A case "${item.name}" must fail, never pass silently`,
    );
    if (item.expectText) {
      assertEquals(
        report.failures.some((row) => (row.reason ?? '').includes(item.expectText!)),
        true,
        `P2-A case "${item.name}" expected "${item.expectText}"; got ${
          JSON.stringify(report.failures)
        }`,
      );
    }
    assertThrows(() => assertTokensCssContrast(report), Error);
  }

  // App-region lexical conflict detector: names token and line across all unmodeled constructs.
  const appRegionCases: readonly {
    readonly name: string;
    readonly css: string;
    readonly expectedToken: string;
  }[] = [
    {
      name: '!important',
      css: ':root { --ns-primary-fg: #3a3a3a !important; }',
      expectedToken: '--ns-primary-fg',
    },
    {
      name: 'body selector',
      css: 'body { --ns-primary-fg: #3a3a3a; }',
      expectedToken: '--ns-primary-fg',
    },
    { name: 'universal selector', css: '* { --ns-ring: #ffffff; }', expectedToken: '--ns-ring' },
    {
      name: 'CSS nesting',
      css: `${L} { &[data-scheme='dark'] { --ns-primary-fg: #3a3a3a; } }`,
      expectedToken: '--ns-primary-fg',
    },
    {
      name: '@property rule',
      css:
        '@property --ns-primary-fg { syntax: "<color>"; inherits: true; initial-value: #3a3a3a; }',
      expectedToken: '--ns-primary-fg',
    },
    {
      name: '@scope rule',
      css: '@scope (:root) { :root { --ns-primary-fg: #3a3a3a; } }',
      expectedToken: '--ns-primary-fg',
    },
    {
      name: '@layer with !important',
      css: '@layer overrides { :root { --ns-ring: #ffffff !important; } }',
      expectedToken: '--ns-ring',
    },
    {
      name: 'escaped property name',
      css: ':root { --ns-primary-f\\67: #3a3a3a; }',
      expectedToken: '--ns-primary-fg',
    },
    {
      name: 'escaped leading dashes',
      css: ':root { \\2d\\2d ns-primary-fg: #3a3a3a; }',
      expectedToken: '--',
    },
    { name: '@import in app region', css: '@import url("extra.css");', expectedToken: '@import' },
    {
      name: 'unclosed comment in app region',
      css: '/* unclosed',
      expectedToken: 'unclosed comment',
    },
    {
      name: 'unclosed multiline string in app region',
      css: '.a { content: "oops\n}\n:root { --ns-primary-fg: #3a3a3a; }\n.b { content: "end"; }',
      expectedToken: '--ns-primary-fg',
    },
    {
      name: 'transitive var() closure token in app region',
      css: `${D} { --ns-primary-fg: var(--brand-ink); }\n:where(:root) { --brand-ink: #3a3a3a; }`,
      expectedToken: '--ns-primary-fg',
    },
  ];
  for (const item of appRegionCases) {
    const report = checkTokensCssContrast(`${studioCss}\n${item.css}\n`);
    const match = report.failures.find((row) => {
      const reason = row.reason ?? '';
      return reason.includes('cannot verify') &&
        reason.includes(item.expectedToken) &&
        /line \d+/.test(reason);
    });
    assertEquals(
      Boolean(match),
      true,
      `App-region case "${item.name}" must report "cannot verify" with token & line; got ${
        JSON.stringify(report.failures)
      }`,
    );
  }

  // P2-B decoy: unrelated app block with :root + [data-theme='marketing'] must not hijack preset.
  const decoyBlock = ":root,\n[data-theme='marketing'] {\n  --brand-hero: #ff5500;\n}\n";
  const cleanWithDecoy = checkTokensCssContrast(`${studioCss}\n${decoyBlock}`);
  assertEquals(cleanWithDecoy.failures, []);
  assertEquals(cleanWithDecoy.checks, 114);

  const failingWithDecoy = checkTokensCssContrast(`${studioCss}\n${FAIL_L}\n${decoyBlock}`);
  assertEquals(
    failingWithDecoy.failures.some((row) =>
      row.scheme === 'light' && row.pair === 'primary-fg/primary'
    ),
    true,
  );

  // Explicit preset option validates against known presets and fails closed on unknown presets.
  const explicitOk = checkTokensCssContrast(`${studioCss}\n${decoyBlock}`, {
    preset: 'studio-utility',
  });
  assertEquals(explicitOk.failures, []);
  const explicitUnknown = checkTokensCssContrast(studioCss, { preset: 'unknown-preset' });
  assertEquals(
    explicitUnknown.failures.some((row) => (row.reason ?? '').includes('unknown token preset')),
    true,
  );

  // Ordinary component CSS using var(--ns-*) and app-own custom properties must never be flagged.
  const realisticAppCss = [
    studioCss,
    '@layer app-overrides;',
    ':root { --brand-hero: #ff5500; --app-gap: 12px !important; }',
    '.btn { color: var(--ns-primary-fg); background: var(--ns-primary); border-color: var(--ns-border, #ccc); }',
    '.btn:focus-visible { outline: 2px solid var(--ns-ring); }',
    '@media (min-width: 768px) { .card { background: var(--ns-card); color: var(--ns-fg); --ns-space-4: 20px; } }',
  ].join('\n');
  assertEquals(checkTokensCssContrast(realisticAppCss).failures, []);

  // Memoized var() DAG (depth 20, two refs per level) resolves cleanly without exponential blowup,
  // while excessive var() depth (> 32) and wide expansion budgets (> 256) fail closed with cannot verify.
  let dagDecl = '  --ns-dag-0: #ffffff;\n';
  for (let i = 1; i <= 20; i++) {
    dagDecl += `  --ns-dag-${i}: color-mix(in srgb, var(--ns-dag-${i - 1}), var(--ns-dag-${
      i - 1
    }));\n`;
  }
  dagDecl += '  --ns-primary-fg: var(--ns-dag-20);\n';
  assertEquals(checkTokensCssContrast(`${studioCss}\n${L} {\n${dagDecl}}\n`).failures, []);

  let deepDecl = '  --ns-deep-0: #ffffff;\n';
  for (let i = 1; i <= 40; i++) deepDecl += `  --ns-deep-${i}: var(--ns-deep-${i - 1});\n`;
  deepDecl += '  --ns-primary-fg: var(--ns-deep-40);\n';
  const deepReport = checkTokensCssContrast(`${studioCss}\n${L} {\n${deepDecl}}\n`);
  assertEquals(
    deepReport.failures.some((row) =>
      (row.reason ?? '').includes('cannot verify') &&
      (row.reason ?? '').includes('maximum depth')
    ),
    true,
  );

  let wideDecl = '';
  for (let i = 0; i < 270; i++) wideDecl += `  --ns-wide-${i}: #ffffff;\n`;
  let level = Array.from({ length: 270 }, (_, i) => `var(--ns-wide-${i})`);
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(
        i + 1 < level.length ? `color-mix(in srgb, ${level[i]}, ${level[i + 1]})` : level[i],
      );
    }
    level = next;
  }
  wideDecl += `  --ns-primary-fg: ${level[0]};\n`;
  const wideReport = checkTokensCssContrast(`${studioCss}\n${L} {\n${wideDecl}}\n`);
  assertEquals(
    wideReport.failures.some((row) =>
      (row.reason ?? '').includes('cannot verify') &&
      (row.reason ?? '').includes('expansion budget')
    ),
    true,
  );
});

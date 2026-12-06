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

Deno.test('CSS contrast checker rejects failing *-fg (< 4.5:1) and ring (< 3:1) in Light or Dark', async () => {
  const { assertTokensCssContrast, checkTokensCssContrast } = await import('../../tokens.ts');
  const studioCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );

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

Deno.test('CSS contrast checker fails closed on light-dark(), nested var(), relative rgb(), non---ns vars, and @media overrides', async () => {
  const { assertTokensCssContrast, checkTokensCssContrast } = await import('../../tokens.ts');
  const studioCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );
  const lightSel = ":root, [data-theme='studio'][data-flavor='utility']:not([data-scheme='dark'])";
  const darkSel = "[data-theme='studio'][data-flavor='utility'][data-scheme='dark']";

  // 1. light-dark() evaluates per scheme and fails low-contrast ~1.1:1 pair
  const lightDark = checkTokensCssContrast(
    `${studioCss}\n${lightSel} {\n  --ns-primary: #ffffff;\n  --ns-primary-fg: light-dark(#eeeeee, #222222);\n}\n`,
  );
  assertEquals(
    lightDark.failures.some((row) => row.scheme === 'light' && row.pair === 'primary-fg/primary'),
    true,
  );

  // 2. Nested var() fallback resolves concrete fallback (~1.1:1) and fails closed when unresolvable
  const nestedResolved = checkTokensCssContrast(
    `${studioCss}\n${lightSel} {\n  --ns-primary: #ffffff;\n  --ns-primary-fg: var(--ns-missing, var(--ns-also-missing, #eeeeee));\n}\n`,
  );
  assertEquals(
    nestedResolved.failures.some((row) =>
      row.scheme === 'light' && row.pair === 'primary-fg/primary'
    ),
    true,
  );
  const nestedUnresolved = checkTokensCssContrast(
    `${studioCss}\n${lightSel} {\n  --ns-primary-fg: var(--ns-missing, var(--ns-also-missing));\n}\n`,
  );
  assertEquals(
    nestedUnresolved.failures.some((row) =>
      row.scheme === 'light' && row.pair === 'primary-fg/primary' &&
      (row.reason ?? '').includes('cannot resolve') &&
      (row.reason ?? '').includes('--ns-primary-fg')
    ),
    true,
  );
  assertThrows(() => assertTokensCssContrast(nestedUnresolved), Error, 'cannot resolve');

  // 3. Relative color syntax rgb(from ...) fails closed with "cannot resolve" naming token & selector
  const relativeRgb = checkTokensCssContrast(
    `${studioCss}\n${lightSel} {\n  --ns-primary: #ffffff;\n  --ns-primary-fg: rgb(from #ffffff r g b / 0.9);\n}\n`,
  );
  assertEquals(
    relativeRgb.failures.some((row) =>
      row.scheme === 'light' && row.pair === 'primary-fg/primary' &&
      (row.reason ?? '').includes('cannot resolve') &&
      (row.reason ?? '').includes('--ns-primary-fg') &&
      (row.reason ?? '').includes('selector')
    ),
    true,
  );

  // 4. Non---ns-* custom var resolves when defined (failing low contrast) and fails closed when undefined
  const nonNsDefined = checkTokensCssContrast(
    `${studioCss}\n${lightSel} {\n  --brand-fg: #eeeeee;\n  --ns-primary: #ffffff;\n  --ns-primary-fg: var(--brand-fg);\n}\n`,
  );
  assertEquals(
    nonNsDefined.failures.some((row) =>
      row.scheme === 'light' && row.pair === 'primary-fg/primary'
    ),
    true,
  );
  const nonNsMissing = checkTokensCssContrast(
    `${studioCss}\n${lightSel} {\n  --ns-primary-fg: var(--brand-undefined);\n}\n`,
  );
  assertEquals(
    nonNsMissing.failures.some((row) =>
      row.scheme === 'light' && row.pair === 'primary-fg/primary' &&
      (row.reason ?? '').includes('cannot resolve')
    ),
    true,
  );

  // 5. @media (prefers-color-scheme: dark) ring override is evaluated (both attributed and bare :root)
  const mediaDarkAttr = checkTokensCssContrast(
    `${studioCss}\n@media (prefers-color-scheme: dark) {\n  ${darkSel} {\n    --ns-ring: #18181a;\n  }\n}\n`,
  );
  assertEquals(
    mediaDarkAttr.failures.some((row) => row.scheme === 'dark' && row.foregroundRole === 'ring'),
    true,
  );
  const mediaDarkRoot = checkTokensCssContrast(
    `${studioCss}\n@media (prefers-color-scheme: dark) {\n  :root {\n    --ns-ring: #18181a;\n  }\n}\n`,
  );
  assertEquals(
    mediaDarkRoot.failures.some((row) => row.scheme === 'dark' && row.foregroundRole === 'ring'),
    true,
  );

  // 6. Other @media redefining a checked token fails closed; non-color layout tokens in @media still pass
  const unsupportedMediaRing = checkTokensCssContrast(
    `${studioCss}\n@media (min-width: 1px) {\n  :root {\n    --ns-ring: #ffffff;\n  }\n}\n`,
  );
  assertEquals(
    unsupportedMediaRing.failures.some((row) =>
      (row.reason ?? '').includes('cannot verify') &&
      (row.reason ?? '').includes('--ns-ring') &&
      (row.reason ?? '').includes('@media (min-width: 1px)')
    ),
    true,
  );
  const harmlessMediaLayout = checkTokensCssContrast(
    `${studioCss}\n@media (min-width: 768px) {\n  :root {\n    --ns-space-4: 20px;\n  }\n}\n`,
  );
  assertEquals(harmlessMediaLayout.failures, []);
});

Deno.test('CSS contrast checker allowlist fails closed with "cannot verify" across all unmodeled CSS constructs', async () => {
  const { assertTokensCssContrast, checkTokensCssContrast } = await import('../../tokens.ts');
  const studioCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );

  const cases: readonly {
    readonly name: string;
    readonly css: string;
    readonly expectedToken: string;
    readonly expectedSelectorPart: string;
    readonly expectedConstructPart: string;
  }[] = [
    {
      name: 'N1 !important declaration',
      css: ':root { --ns-primary-fg: #3a3a3a !important; }',
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: ':root',
      expectedConstructPart: '!important',
    },
    {
      name: 'N3 unquoted attribute selector',
      css:
        'html[data-theme=studio][data-flavor=utility][data-scheme=dark] { --ns-primary-fg: #3a3a3a; }',
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: 'html[data-theme=studio]',
      expectedConstructPart: 'unsupported selector',
    },
    {
      name: 'N4 CSS nesting inside rule body',
      css:
        "[data-theme='studio'][data-flavor='utility'] { &[data-scheme='dark'] { --ns-primary-fg: #3a3a3a; } }",
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: "&[data-scheme='dark']",
      expectedConstructPart: 'nested CSS rule',
    },
    {
      name: 'N5 body element selector',
      css: 'body { --ns-primary-fg: #3a3a3a; }',
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: 'body',
      expectedConstructPart: 'unsupported selector',
    },
    {
      name: 'scheme-inconsistent @media (prefers-color-scheme: light) wrapping dark selector',
      css:
        "@media (prefers-color-scheme: light) { [data-theme='studio'][data-flavor='utility'][data-scheme='dark'] { --ns-primary-fg: #3a3a3a; } }",
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: '@media (prefers-color-scheme: light)',
      expectedConstructPart: 'scheme-inconsistent',
    },
    {
      name: 'universal selector *',
      css: '* { --ns-ring: #ffffff; }',
      expectedToken: '--ns-ring',
      expectedSelectorPart: '*',
      expectedConstructPart: 'unsupported selector',
    },
    {
      name: 'descendant body selector',
      css: "[data-scheme='dark'] body { --ns-primary-fg: #3a3a3a; }",
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: "[data-scheme='dark'] body",
      expectedConstructPart: 'unsupported selector',
    },
    {
      name: 'repeated :root specificity bump',
      css: ':root:root:root:root { --ns-primary-fg: #ffffff; }',
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: ':root:root:root:root',
      expectedConstructPart: 'unsupported selector',
    },
    {
      name: ':is() functional pseudo-class',
      css: ":is(#x, [data-scheme='dark']) { --ns-primary-fg: #3a3a3a; }",
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: ":is(#x, [data-scheme='dark'])",
      expectedConstructPart: 'unsupported selector',
    },
    {
      name: '@scope at-rule',
      css: '@scope (:root) { :root { --ns-primary-fg: #3a3a3a; } }',
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: '@scope (:root)',
      expectedConstructPart: '@scope (:root)',
    },
    {
      name: '@layer with !important',
      css: '@layer overrides { :root { --ns-primary-fg: #3a3a3a !important; } }',
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: '@layer overrides',
      expectedConstructPart: '@layer overrides',
    },
    {
      name: 'escaped custom property name',
      css: ':root { --ns-primary-f\\67: #3a3a3a; }',
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: ':root',
      expectedConstructPart: 'escaped or non-canonical property name',
    },
    {
      name: 'negated @supports not',
      css: '@supports not (display: grid) { :root { --ns-primary-fg: #3a3a3a; } }',
      expectedToken: '--ns-primary-fg',
      expectedSelectorPart: '@supports not (display: grid)',
      expectedConstructPart: '@supports not (display: grid)',
    },
    {
      name: 'var()-referenced custom property overridden inside disallowed selector',
      css:
        ":root, [data-theme='studio'][data-flavor='utility']:not([data-scheme='dark']) { --brand-ink: #ffffff; --ns-primary-fg: var(--brand-ink); }\nbody { --brand-ink: #3a3a3a; }",
      expectedToken: '--brand-ink',
      expectedSelectorPart: 'body',
      expectedConstructPart: 'unsupported selector',
    },
  ];

  for (const item of cases) {
    const report = checkTokensCssContrast(`${studioCss}\n${item.css}\n`);
    const match = report.failures.find((row) => {
      const reason = row.reason ?? '';
      return reason.includes('cannot verify') &&
        reason.includes(item.expectedToken) &&
        reason.includes(item.expectedSelectorPart) &&
        reason.includes(item.expectedConstructPart);
    });
    assertEquals(
      Boolean(match),
      true,
      `Case "${item.name}" must fail closed with "cannot verify" naming token, selector, and construct; got: ${
        JSON.stringify(report.failures)
      }`,
    );
    assertThrows(() => assertTokensCssContrast(report), Error, 'cannot verify');
  }

  // Non-checked declarations inside disallowed constructs must not cause false positives.
  const harmless = checkTokensCssContrast(
    `${studioCss}\nbody { --app-layout-gap: 12px !important; }\n@layer custom { * { --ns-space-4: 1.5rem; } }\n`,
  );
  assertEquals(harmless.failures, []);
});

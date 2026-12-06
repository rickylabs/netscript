import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import Color from 'npm:colorjs.io@0.5.2';
import { buildTokens, TOKEN_PRESETS } from '../../tokens.ts';
import type { TokenBuildResult, TokenContextOutput } from '../../tokens.ts';
import { linearEasing } from '../../src/tokens/adapters/format-context.ts';
import { formatFigmaPreset } from '../../src/tokens/adapters/format-figma.ts';
import cvdExceptions from '../../tokens/chart-cvd-exceptions.json' with { type: 'json' };

let cached: Promise<TokenBuildResult> | undefined;
const built = () => cached ??= buildTokens({ target: 'app' });

const CHART_ROLES = [
  ...Array.from({ length: 8 }, (_, index) => `chart-${index + 1}`),
  ...Array.from({ length: 7 }, (_, index) => `chart-sequential-${index + 1}`),
  ...Array.from({ length: 6 }, (_, index) => `chart-heatmap-${index}`),
  ...Array.from({ length: 7 }, (_, index) => `chart-diverging-${index + 1}`),
  'chart-track',
  'chart-grid',
  'chart-axis',
  'chart-threshold',
  'chart-threshold-halo',
  'chart-tooltip-bg',
  'chart-tooltip-fg',
];

type Simulation = 'protan' | 'deutan' | 'tritan';

// Machado, Oliveira & Fernandes (2009) dichromacy at severity 1.0, applied in linear sRGB.
const MACHADO: Readonly<Record<Simulation, readonly (readonly number[])[]>> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};
const SIMULATIONS = Object.keys(MACHADO) as Simulation[];

function effective(build: TokenBuildResult): TokenContextOutput[] {
  return build.contexts.filter((context) => context.requestedDensity === 'comfortable');
}

function oklab(hex: string, kind?: Simulation): number[] {
  const linear = new Color(hex).to('srgb-linear').coords.map(Number);
  const rgb = kind
    ? MACHADO[kind].map((row) =>
      Math.min(1, Math.max(0, row[0] * linear[0] + row[1] * linear[1] + row[2] * linear[2]))
    )
    : linear;
  return new Color('srgb-linear', rgb as [number, number, number]).to('oklab').coords.map(Number);
}

/** Euclidean OKLab distance × 100, optionally under simulated dichromacy. */
function deltaE(a: string, b: string, kind?: Simulation): number {
  const [x, y] = [oklab(a, kind), oklab(b, kind)];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** The weakest of the three simulated dichromacies for one pair. */
function weakest(a: string, b: string): { simulation: Simulation; deltaE: number } {
  return SIMULATIONS.map((simulation) => ({ simulation, deltaE: deltaE(a, b, simulation) }))
    .reduce((low, entry) => entry.deltaE < low.deltaE ? entry : low);
}

/** Composite a possibly translucent color over an opaque ground, in sRGB. */
function over(foreground: string, ground: string): string {
  const top = new Color(foreground), base = new Color(ground).to('srgb');
  const alpha = top.alpha ?? 1;
  const mixed = top.to('srgb').coords.map((value, index) =>
    Number(value) * alpha + Number(base.coords[index]) * (1 - alpha)
  );
  return new Color('srgb', mixed as [number, number, number]).toString({ format: 'hex' });
}

/** WCAG 2 contrast ratio between two opaque colors. */
function contrast(a: string, b: string): number {
  const [x, y] = [a, b].map((value) => new Color(value).luminance).sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

function lch(hex: string): { l: number; c: number } {
  const [l, c] = new Color(hex).to('oklch').coords.map(Number);
  return { l, c: Number.isFinite(c) ? c : 0 };
}

function hex(context: TokenContextOutput, name: string): string {
  const value = context.tokens[name]?.hex;
  if (!value) throw new Error(`Missing ${context.preset.id}/${context.scheme}/${name}`);
  return value;
}

Deno.test('every preset resolves every chart role in Light and Dark', async () => {
  const contexts = effective(await built());
  assertEquals(contexts.length, TOKEN_PRESETS.length * 2);
  for (const context of contexts) {
    for (const name of CHART_ROLES) {
      assertEquals(context.tokens[name]?.type, 'color', `${context.preset.id}/${name}`);
    }
  }
});

Deno.test('categorical slots 6-8 pass the band, chroma and separation gates', async () => {
  for (const context of effective(await built())) {
    const id = `${context.preset.id}/${context.scheme}`;
    const palette = CHART_ROLES.slice(0, 8).map((name) => hex(context, name));
    const [low, high] = context.scheme === 'light' ? [0.43, 0.78] : [0.48, 0.7];
    for (const index of [5, 6, 7]) {
      const { l, c } = lch(palette[index]);
      assert(l >= low && l <= high, `${id}/chart-${index + 1} lightness ${l}`);
      assert(c >= 0.1, `${id}/chart-${index + 1} chroma ${c}`);
      for (const [other, color] of palette.entries()) {
        if (other === index) continue;
        const distance = deltaE(palette[index], color);
        assert(distance >= 6, `${id} chart-${index + 1}/chart-${other + 1} ΔE ${distance}`);
      }
    }
    for (const index of [4, 5, 6]) {
      const pair = `${index + 1}-${index + 2}`;
      const normal = deltaE(palette[index], palette[index + 1]);
      assert(normal >= 15, `${id} adjacent ${pair} ΔE ${normal}`);
      // Adjacent pairs never fall under the floor of 6, under any simulation.
      const cvd = weakest(palette[index], palette[index + 1]);
      assert(cvd.deltaE >= 6, `${id} adjacent ${pair} ${cvd.simulation} ΔE ${cvd.deltaE}`);
    }
  }
});

Deno.test('every pair with slots 6-8 under ΔE 8 in any simulation is a listed exception', async () => {
  const measured: typeof cvdExceptions.exceptions = [];
  for (const context of effective(await built())) {
    const palette = CHART_ROLES.slice(0, 8).map((name) => hex(context, name));
    for (const index of [5, 6, 7]) {
      for (let other = 0; other < index; other++) {
        const cvd = weakest(palette[index], palette[other]);
        if (cvd.deltaE >= cvdExceptions.target) continue;
        measured.push({
          preset: context.preset.id,
          scheme: context.scheme,
          pair: [other + 1, index + 1],
          simulation: cvd.simulation,
          deltaE: Math.round(cvd.deltaE * 100) / 100,
        });
      }
    }
  }
  // Unused, fixed, changed and duplicate entries all fail: the list is exactly what the build has.
  assertEquals(cvdExceptions.exceptions, measured);
});

Deno.test('the README binds secondary encoding to the first series count with an exception', async () => {
  const readme = await Deno.readTextFile(new URL('../../tokens/README.md', import.meta.url));
  assertStringIncludes(readme, 'A color-only legend is not enough.');
  for (const preset of TOKEN_PRESETS) {
    const entries = cvdExceptions.exceptions.filter((entry) => entry.preset === preset.id);
    const first = Math.min(...entries.map((entry) => Math.max(...entry.pair)));
    assertStringIncludes(readme, `| \`${preset.id}\` | ${first} | ${entries.length} |`);
  }
});

Deno.test('the threshold line separates from the plot ground and every mark through its halo', async () => {
  let rawMinimum = Infinity;
  for (const context of effective(await built())) {
    const id = `${context.preset.id}/${context.scheme}`;
    const ground = hex(context, 'bg');
    const flat = (name: string) => over(hex(context, name), ground);
    const line = flat('chart-threshold'), halo = flat('chart-threshold-halo');
    for (const surface of ['bg', 'card', 'card-bg']) {
      const ratio = contrast(line, flat(surface));
      assert(ratio >= 3, `${id} threshold on ${surface} ${ratio}`);
    }
    assert(contrast(line, halo) >= 3, `${id} threshold on its halo ${contrast(line, halo)}`);
    for (const name of CHART_ROLES.slice(0, 8)) {
      const mark = flat(name);
      assert(contrast(halo, mark) >= 3, `${id} halo against ${name} ${contrast(halo, mark)}`);
      rawMinimum = Math.min(rawMinimum, contrast(line, mark));
    }
  }
  // Without the halo the dashed line can vanish on a mark of equal luminance.
  assert(rawMinimum < 1.1, `raw threshold-to-mark minimum ${rawMinimum}`);
});

Deno.test('categorical slots 6-8 keep one ramp hue in both schemes', async () => {
  const contexts = effective(await built());
  for (const preset of TOKEN_PRESETS) {
    const [light, dark] = ['light', 'dark'].map((scheme) =>
      contexts.find((context) => context.preset.id === preset.id && context.scheme === scheme)!
    );
    for (const slot of [6, 7, 8]) {
      const hue = (context: TokenContextOutput) =>
        context.tokens[`chart-${slot}`].value.match(/^var\(--ns-([a-z]+)-\d+\)$/)?.[1];
      assert(hue(light), `${preset.id}/chart-${slot} is not a ramp alias`);
      assertEquals(hue(light), hue(dark), `${preset.id}/chart-${slot}`);
    }
  }
});

Deno.test('sequential, heatmap and diverging ramps stay ordered in each scheme', async () => {
  for (const context of effective(await built())) {
    const id = `${context.preset.id}/${context.scheme}`;
    // Low values recede toward the surface: darker-to-lighter in Dark, lighter-to-darker in Light.
    const rising = context.scheme === 'dark' ? 1 : -1;
    const ordered = (names: string[], minimum: number, label: string) => {
      const lightness = names.map((name) => lch(hex(context, name)).l);
      for (let index = 1; index < lightness.length; index++) {
        const step = (lightness[index] - lightness[index - 1]) * rising;
        assert(step >= minimum, `${id} ${label} step ${index}: ΔL ${step}`);
      }
    };
    ordered(CHART_ROLES.slice(8, 15), 0.045, 'sequential');
    ordered(CHART_ROLES.slice(16, 21), 0.06, 'heatmap');
    const empty = deltaE(hex(context, 'chart-heatmap-0'), hex(context, 'chart-heatmap-1'));
    assert(empty >= 5, `${id} heatmap 0/1 ΔE ${empty}`);
    const diverging = CHART_ROLES.slice(21, 28);
    // The midpoint is the theme's own neutral: no more chromatic than its ground and ink.
    const neutral = Math.max(lch(hex(context, 'bg')).c, lch(hex(context, 'fg')).c) + 0.01;
    const midpoint = lch(hex(context, diverging[3])).c;
    assert(midpoint <= neutral, `${id} diverging midpoint chroma ${midpoint} > ${neutral}`);
    // Each arm moves away from the midpoint toward its pole.
    for (const arm of [diverging.slice(0, 4).reverse(), diverging.slice(3)]) {
      const midpoint = hex(context, arm[0]);
      const distances = arm.map((name) => deltaE(midpoint, hex(context, name)));
      for (let index = 1; index < distances.length; index++) {
        assert(distances[index] > distances[index - 1] + 4, `${id} diverging ${arm[index]}`);
      }
    }
  }
});

Deno.test('chart ramps derive from live roles so overrides cascade', async () => {
  const build = await built();
  const css = build.files['tokens.css'];
  assertStringIncludes(
    css,
    '--ns-chart-sequential-1: color-mix(in oklab, var(--ns-chart-2) 16%, var(--ns-bg));',
  );
  assertStringIncludes(css, '--ns-chart-grid: color-mix(in srgb, var(--ns-fg) 12%, var(--ns-bg));');
  assertStringIncludes(css, '--ns-chart-tooltip-bg: var(--ns-tooltip-bg);');
  assertEquals(/--ns-chart-[a-z0-9-]+: #[0-9a-f]{6};/.test(css), true, 'hex fallbacks remain');
});

Deno.test('enter, exit and settle motion roles emit CSS and a linear() spring', async () => {
  const build = await built();
  const css = build.files['tokens.css'];
  for (
    const [name, value] of [
      ['motion-duration-enter', '220ms'],
      ['motion-duration-exit', '200ms'],
      ['motion-duration-settle', '400ms'],
      ['motion-easing-enter', 'cubic-bezier(0.16, 1, 0.3, 1)'],
      ['motion-easing-exit', 'cubic-bezier(0.4, 0, 1, 1)'],
    ]
  ) assertStringIncludes(css, `--ns-${name}: ${value};`);
  const settle = build.contexts[0].tokens['motion-easing-settle'];
  assertEquals(settle.type, 'cubicBezier');
  assert(settle.value.startsWith('linear(0, 0.062, 0.192,'), settle.value);
  assert(settle.value.endsWith(', 0.999, 1)'), settle.value);
  // DTCG readers without the extension resolve the nearest cubic Bézier.
  assertEquals(settle.resolved, [0.25, 0.3, 0.1, 1]);
  assertStringIncludes(css, `--ns-motion-easing-settle: ${settle.value};`);
});

const LINEAR_SUPPORTS = '@supports (animation-timing-function: linear(0, 1)) {';
const SETTLE_BEZIER = 'cubic-bezier(0.25, 0.3, 0.1, 1)';

/** Split token CSS into its unconditional rules and the `linear()` @supports block. */
function linearBlocks(css: string): { base: string; supported: string } {
  const start = css.indexOf(LINEAR_SUPPORTS);
  assert(start > 0, 'token CSS carries a linear() @supports block');
  const end = css.indexOf('\n@supports', start + 1);
  const supported = css.slice(start, end === -1 ? undefined : end);
  return { base: css.slice(0, start) + (end === -1 ? '' : css.slice(end)), supported };
}

Deno.test('the settle spring ships a Bézier base and a linear() override behind @supports', async () => {
  for (const preset of ['studio-utility', 'liquid']) {
    const build = await buildTokens({ target: 'app', preset });
    const css = build.files['tokens.css'];
    const { base, supported } = linearBlocks(css);
    const contexts = (base.match(/^\/\* Preset /gm) ?? []).length;
    assert(contexts >= 2, `${preset}: preset blocks`);
    // Browsers without linear() keep the nearest DTCG Bézier instead of the initial `ease`.
    assertEquals(
      base.split(`--ns-motion-easing-settle: ${SETTLE_BEZIER};`).length - 1,
      contexts,
      `${preset}: one Bézier base per context`,
    );
    assertEquals(base.includes('linear('), false, `${preset}: no unguarded linear()`);
    const settle = build.contexts.find((entry) => entry.preset.id === preset)!
      .tokens['motion-easing-settle'].value;
    assertEquals(
      supported.split(`--ns-motion-easing-settle: ${settle};`).length - 1,
      contexts,
      `${preset}: one linear() override per context`,
    );
    assert(
      css.indexOf(LINEAR_SUPPORTS) > css.lastIndexOf(`: ${SETTLE_BEZIER};`),
      'override follows',
    );
  }
});

Deno.test('Figma exports the exact linear() spring with its Bézier fallback in both modes', async () => {
  const build = await built();
  for (const preset of TOKEN_PRESETS) {
    const variable = formatFigmaPreset(build.contexts, preset.id).variables.find((entry) =>
      entry.name === 'motion-easing-settle'
    )!;
    for (const scheme of ['light', 'dark'] as const) {
      const token = build.contexts.find((entry) =>
        entry.preset.id === preset.id && entry.scheme === scheme
      )!.tokens['motion-easing-settle'];
      assert(token.value.startsWith('linear('), `${preset.id}/${scheme}`);
      assertEquals(variable.values[scheme === 'light' ? 'Light' : 'Dark'], token.value);
    }
    assertEquals(variable.type, 'STRING');
    assertStringIncludes(variable.description ?? '', SETTLE_BEZIER);
  }
});

Deno.test('linear() serialization accepts placed stops and rejects malformed progress', () => {
  assertEquals(linearEasing([0, [0.5, 0.25], 1]), 'linear(0, 0.5 25%, 1)');
  for (const stops of [[0], [0, [0.5, 1.5], 1], [0, [0.5, 0.6], [0.7, 0.4], 1], [0, NaN]]) {
    let failed = false;
    try {
      linearEasing(stops as (number | [number, number])[]);
    } catch {
      failed = true;
    }
    assert(failed, JSON.stringify(stops));
  }
});

Deno.test('apps override the new motion roles through the semantic alias path', async () => {
  const build = await buildTokens({
    target: 'app',
    preset: 'studio-utility',
    override: {
      semantic: {
        'motion-duration-enter': { $type: 'duration', $value: '{semantic.motion-duration-slow}' },
        'motion-easing-settle': { $type: 'cubicBezier', $value: '{semantic.motion-easing-enter}' },
        'motion-easing-normal': { $type: 'cubicBezier', $value: '{semantic.motion-easing-settle}' },
      },
    },
  });
  const context = build.contexts.find((entry) => entry.preset.id === 'studio-utility')!;
  assertEquals(context.tokens['motion-duration-enter'].value, 'var(--ns-motion-duration-slow)');
  assertEquals(context.tokens['motion-easing-settle'].value, 'var(--ns-motion-easing-enter)');
  assertEquals(context.tokens['motion-easing-normal'].value, 'var(--ns-motion-easing-settle)');
  const css = build.files['tokens.css'];
  assertStringIncludes(css, '--ns-motion-easing-settle: var(--ns-motion-easing-enter);');
  assertEquals(css.includes('linear('), false, 'an overridden spring needs no linear() guard');
});

import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import Color from 'npm:colorjs.io@0.5.2';
import { buildTokens, TOKEN_PRESETS } from '../../tokens.ts';
import type { TokenBuildResult, TokenContextOutput } from '../../tokens.ts';
import { linearEasing } from '../../src/tokens/adapters/format-context.ts';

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
  'chart-tooltip-bg',
  'chart-tooltip-fg',
];

// Machado, Oliveira & Fernandes (2009) dichromacy at severity 1.0, applied in linear sRGB.
const MACHADO: Readonly<Record<'protan' | 'deutan', readonly (readonly number[])[]>> = {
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
};

// Adjacent CVD separation below the 8 target, at or above the 6 floor that requires secondary
// encoding. Each entry is a measured, documented exception; an unused entry fails.
const CVD_FLOOR_EXCEPTIONS = new Set(['liquid/light/6-7', 'liquid/dark/6-7']);

function effective(build: TokenBuildResult): TokenContextOutput[] {
  return build.contexts.filter((context) => context.requestedDensity === 'comfortable');
}

function oklab(hex: string, kind?: 'protan' | 'deutan'): number[] {
  const linear = new Color(hex).to('srgb-linear').coords.map(Number);
  const rgb = kind
    ? MACHADO[kind].map((row) =>
      Math.min(1, Math.max(0, row[0] * linear[0] + row[1] * linear[1] + row[2] * linear[2]))
    )
    : linear;
  return new Color('srgb-linear', rgb as [number, number, number]).to('oklab').coords.map(Number);
}

/** Euclidean OKLab distance × 100, optionally under simulated dichromacy. */
function deltaE(a: string, b: string, kind?: 'protan' | 'deutan'): number {
  const [x, y] = [oklab(a, kind), oklab(b, kind)];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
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
  const used = new Set<string>();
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
      const cvd = Math.min(
        deltaE(palette[index], palette[index + 1], 'protan'),
        deltaE(palette[index], palette[index + 1], 'deutan'),
      );
      if (cvd < 8) {
        assert(CVD_FLOOR_EXCEPTIONS.has(`${id}/${pair}`), `${id} adjacent ${pair} CVD ΔE ${cvd}`);
        assert(cvd >= 6, `${id} adjacent ${pair} CVD ΔE ${cvd} is below the floor`);
        used.add(`${id}/${pair}`);
      }
    }
  }
  assertEquals([...used].sort(), [...CVD_FLOOR_EXCEPTIONS].sort());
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
});

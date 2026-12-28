import { assert, assertEquals, assertFalse } from '@std/assert';
import {
  NETSCRIPT_ROLES,
  netscriptContexts,
  netscriptContrastCoverage,
  netscriptFiles,
} from '../../scripts/netscript-theme.ts';
import { tokenContrastColor } from '../../src/tokens/adapters/contrast-color.ts';
import {
  assertTokenContrast,
  evaluateTokenContrast,
} from '../../src/tokens/domain/check-token-contrast.ts';
import { TOKEN_PRESETS } from '../../src/tokens/domain/token-presets.ts';
// Package-local reference snapshot (see ../fixtures/design-system/PROVENANCE.txt).
import design from '../fixtures/design-system/tokens.json' with {
  type: 'json',
};

/** Roles that already hold a value of the design under another name. */
const EXISTING: Readonly<Record<string, string>> = {
  '--ns-depth-code-function': '--ns-code-syntax-function',
  '--ns-plot-band': '--ns-chart-track',
  '--ns-plot-mark-edge': '--ns-chart-7',
  '--ns-plot-next-bottom': '--ns-depth-bottom-signal',
  '--ns-plot-blue': '--ns-chart-3',
  '--ns-plot-ochre': '--ns-chart-4',
  '--ns-plot-violet': '--ns-chart-5',
  '--ns-plot-green': '--ns-chart-6',
  '--ns-plot-on-signal-heat': '--ns-plot-on-heat',
  ...Object.fromEntries(
    [0, 1, 2, 3, 4, 5].flatMap((step) => [
      [`--ns-plot-heat-${step}`, `--ns-chart-heatmap-${step}`],
      [`--ns-plot-blue-${step}`, `--ns-chart-sequential-${step + 1}`],
    ]),
  ),
};

const contexts = await netscriptContexts();

Deno.test('the theme has every color of the approved design, in light and in dark', () => {
  const colors: readonly { token: string; light: string; dark: string }[] = design;
  assertEquals(colors.length, 93);
  for (const { scheme, tokens } of contexts) {
    for (const color of colors) {
      const name = (EXISTING[color.token] ?? color.token).slice('--ns-'.length);
      assertEquals(tokens[name]?.hex, color[scheme], `${scheme} ${color.token}`);
    }
  }
});

Deno.test('a color of the design that a shared role holds has no second name', () => {
  for (const name of Object.keys(EXISTING)) assertFalse(name in NETSCRIPT_ROLES, name);
});

Deno.test('text and control borders pass the contrast minimum on every surface', () => {
  const report = evaluateTokenContrast(
    contexts,
    netscriptContrastCoverage(),
    [],
    tokenContrastColor,
  );
  assertTokenContrast(report);
  assertEquals(new Set(contexts.map((context) => context.scheme)), new Set(['light', 'dark']));
});

Deno.test('the stylesheet declares every variable that it reads', () => {
  const css = netscriptFiles(contexts)['netscript.css'];
  const declared = new Set([...css.matchAll(/^ {2}(--ns-[a-z0-9-]+):/gm)].map(([, name]) => name));
  for (const [, name] of css.matchAll(/var\((--ns-[a-z0-9-]+)/g)) assert(declared.has(name), name);
});

Deno.test('the theme of the documentation is not offered to apps', () => {
  assert(!TOKEN_PRESETS.some((preset) => preset.id === 'netscript'));
});

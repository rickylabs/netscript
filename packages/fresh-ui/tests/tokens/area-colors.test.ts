import type Color from 'npm:colorjs.io@0.5.2';
import { assert, assertEquals } from '@std/assert';
import {
  THEME_AREA_SURFACES,
  type ThemeAreaName,
  type ThemeAreaSurface,
  TOKEN_PRESETS,
} from '../../token-config.ts';
import { pairs, roleRegistry } from '../../src/tokens/assets/quality.generated.ts';
import {
  collectReferencedCustomProps,
  hexAlphaOf,
  hexOf,
  oklchCssOf,
  resolveCssColorExpression,
  sourceOver,
} from '../../src/tokens/theme/color-math.ts';
import { leastContrast, oklchOf } from '../../src/tokens/theme/contrast-shades.ts';
import {
  evaluateAreaMatrix,
  resolveCssSchemeTokens,
  type ResolvedSchemeMap,
} from '../../src/tokens/theme/css-cascade.ts';
import { belongsToTheme } from '../../src/tokens/theme/css-contrast.ts';
import {
  resolveActivePresetContext,
  segmentTokensCss,
} from '../../src/tokens/theme/generated-blocks.ts';
import {
  checkTokensCssContrast,
  generateBrandTheme,
  preserveRebuiltTokensCss,
  stripBrandThemeBlock,
} from '../../tokens.ts';

const SCHEME_INTERNAL = /(?:^|-)(?:l|d)-/;

let presetCssCache: Map<string, string> | undefined;
async function loadAllPresetCss(): Promise<Map<string, string>> {
  if (presetCssCache) return presetCssCache;
  presetCssCache = new Map();
  for (const { id } of TOKEN_PRESETS) {
    presetCssCache.set(
      id,
      await Deno.readTextFile(new URL(`../../registry/theme/presets/${id}.css`, import.meta.url)),
    );
  }
  return presetCssCache;
}

/** Resolve all tokens inside an area with real CSS custom-property inheritance over `:root`. */
function resolveAreaTokens(
  css: string,
  presetId: string,
  area: ThemeAreaName,
  scheme: 'light' | 'dark',
): ResolvedSchemeMap {
  const segmented = segmentTokensCss(css);
  const { context } = resolveActivePresetContext(segmented.generatedRules, presetId);
  const root = resolveCssSchemeTokens(css, presetId)[scheme];
  const areaRules = segmented.generatedRules.filter((rule) => rule.area === area);
  const cells = evaluateAreaMatrix(segmented.generatedRules, context, area);
  const cell =
    cells.find((entry) =>
      entry.effectiveScheme === scheme && entry.dataScheme === scheme &&
      entry.activeSupports.length === Math.max(...cells.map((c) => c.activeSupports.length))
    ) ?? cells.find((entry) => entry.effectiveScheme === scheme);
  if (!cell || areaRules.length === 0) return root;

  // Build full area declarations (not pruned to contrast-relevant roles).
  const areaDecls: Record<string, string> = {};
  const attrs = context.language
    ? { theme: context.language, flavor: context.flavor, scheme }
    : { theme: scheme, flavor: undefined, scheme };
  const winners = new Map<string, { value: string; spec: number; order: number }>();
  for (const rule of areaRules) {
    let bestSpec = -1;
    for (const parsed of rule.parsedSelectors) {
      const ok = parsed.isRoot ||
        ((parsed.theme === undefined || attrs.theme === parsed.theme) &&
          (parsed.flavor === undefined || attrs.flavor === parsed.flavor) &&
          (parsed.scheme === undefined || attrs.scheme === parsed.scheme) &&
          (!parsed.notTheme || attrs.theme === undefined) &&
          (!parsed.notFlavor || attrs.flavor === undefined) &&
          (!parsed.notSchemeDark || attrs.scheme !== 'dark'));
      if (ok && parsed.specificity > bestSpec) bestSpec = parsed.specificity;
    }
    if (bestSpec < 0) continue;
    for (const [role, value] of Object.entries(rule.nsDeclarations)) {
      const prev = winners.get(role);
      if (!prev || bestSpec > prev.spec || (bestSpec === prev.spec && rule.order >= prev.order)) {
        winners.set(role, { value, spec: bestSpec, order: rule.order });
      }
    }
  }
  for (const [role, { value }] of winners) areaDecls[`--ns-${role}`] = value;

  // Freeze inherited root properties that transitively reference overridden area props.
  const reverse = new Map<string, string[]>();
  for (const [prop, val] of Object.entries(root.customProps)) {
    if (!val.includes('var(')) continue;
    for (const ref of collectReferencedCustomProps(val)) {
      const list = reverse.get(ref) ?? [];
      list.push(prop);
      reverse.set(ref, list);
    }
  }
  const affected = new Set<string>();
  const queue = Object.keys(areaDecls);
  while (queue.length > 0) {
    const prop = queue.pop()!;
    for (const dep of reverse.get(prop) ?? []) {
      if (!affected.has(dep)) {
        affected.add(dep);
        queue.push(dep);
      }
    }
  }

  const rootMemo = new Map<string, Color | null>();
  const nsTokens: Record<string, string> = {};
  const customProps: Record<string, string> = {};
  const selectors: Record<string, string> = {};
  for (const [role, value] of Object.entries(root.nsTokens)) {
    const prop = `--ns-${role}`;
    if (prop in areaDecls) continue;
    let effective = value;
    if (affected.has(prop)) {
      const resolved = resolveCssColorExpression(
        value,
        root.customProps,
        scheme,
        new Set(),
        rootMemo,
      );
      if (resolved) effective = oklchCssOf(resolved);
    }
    nsTokens[role] = effective;
    customProps[prop] = effective;
    selectors[prop] = root.selectors[prop];
  }
  for (const [prop, value] of Object.entries(areaDecls)) {
    const role = prop.slice('--ns-'.length);
    nsTokens[role] = value;
    customProps[prop] = value;
    selectors[prop] = area;
  }
  return { nsTokens, customProps, selectors };
}

function colorOf(
  map: ResolvedSchemeMap,
  scheme: 'light' | 'dark',
  role: string,
): Color | undefined {
  const expr = map.nsTokens[role];
  return expr ? resolveCssColorExpression(expr, map.customProps, scheme) : undefined;
}

function paintedLayers(
  map: ResolvedSchemeMap,
  scheme: 'light' | 'dark',
  layers: readonly string[],
): Color | undefined {
  return layers.reduce<Color | undefined>((below, layer) => {
    const paint = colorOf(map, scheme, layer);
    return below && paint && sourceOver(paint, below);
  }, colorOf(map, scheme, 'bg'));
}

Deno.test('all 24 themes x sidebar and topbar x 4 surfaces pass all contrast and registered pairs without changing root', async () => {
  const allCss = await loadAllPresetCss();
  const pairFailures: string[] = [];

  for (const { id, language, flavor } of TOKEN_PRESETS) {
    const css = allCss.get(id)!;
    const beforeRoot = resolveCssSchemeTokens(css, id);
    const matchingPresets = new Set(
      TOKEN_PRESETS.filter((p) => p.language === language && p.flavor === flavor).map((p) => p.id),
    );
    const themePairs = pairs.pairs.filter((pair) =>
      !pair.exemption &&
      !SCHEME_INTERNAL.test(pair.foreground) &&
      !pair.background.some((bg) => SCHEME_INTERNAL.test(bg)) &&
      (!pair.presets || pair.presets.some((preset) => matchingPresets.has(preset)))
    );

    for (const area of ['sidebar', 'topbar'] as const) {
      for (const surface of THEME_AREA_SURFACES) {
        const result = generateBrandTheme({
          existingCss: css,
          preset: id,
          ...(area === 'sidebar' ? { sidebar: surface } : { topbar: surface }),
        });

        assertEquals(result.contrast.failures, [], `${id} ${area}=${surface} contrast failures`);
        assert(
          result.contrast.results.some((row) => row.area === area),
          `${id} ${area}=${surface} must include area measurements`,
        );

        const rebuilt = preserveRebuiltTokensCss(result.css, css);
        assert(rebuilt.ok, `${id} ${area}=${surface} rebuild`);
        assertEquals(rebuilt.css, result.css);
        // Root tokens must stay identical.
        const afterRoot = resolveCssSchemeTokens(result.css, id);
        assertEquals(
          afterRoot.light.nsTokens,
          beforeRoot.light.nsTokens,
          `${id} ${area}=${surface} light root`,
        );
        assertEquals(
          afterRoot.dark.nsTokens,
          beforeRoot.dark.nsTokens,
          `${id} ${area}=${surface} dark root`,
        );

        for (const scheme of ['light', 'dark'] as const) {
          const areaMap = resolveAreaTokens(result.css, id, area, scheme);

          // Top bar background must always be opaque in an area.
          if (area === 'topbar') {
            const topbarBg = colorOf(areaMap, scheme, 'topbar-bg');
            assert(
              topbarBg && Number(topbarBg.alpha) >= 1,
              `${id}/${scheme} topbar=${surface} opaque topbar-bg`,
            );
          }

          // Brand area invariants.
          if (surface === 'brand') {
            const bg = colorOf(areaMap, scheme, 'bg')!;
            const fg = colorOf(areaMap, scheme, 'fg')!;
            const primary = colorOf(areaMap, scheme, 'primary')!;
            const primaryFg = colorOf(areaMap, scheme, 'primary-fg')!;
            const ring = colorOf(areaMap, scheme, 'ring')!;
            for (const role of ['nav-active', 'muted']) {
              const fill = colorOf(areaMap, scheme, role);
              const label = `${id}/${scheme} ${area} ${role}`;
              assert(fill, label);
              assert(leastContrast(fg, [fill]) >= 4.5, label);
              if (id === 'studio-signal' && scheme === 'light') {
                assert(leastContrast(fill, [bg]) >= 1.25, `${label} on bright lime`);
              }
            }
            const fills = new Set([hexOf(bg)]);
            for (const state of ['hover', 'active']) {
              const fill = colorOf(areaMap, scheme, `button-quiet-${state}`);
              assert(fill, `${id}/${scheme} ${area} missing quiet button ${state}`);
              const ratio = leastContrast(fg, [fill]);
              assert(ratio >= 4.5, `${id}/${scheme} ${area} quiet button ${state}: ${ratio}`);
              fills.add(hexOf(fill));
            }
            assertEquals(fills.size, 3, `${id}/${scheme} ${area} button states must differ`);
            assertEquals(hexOf(primary), hexOf(fg), `${id}/${scheme} ${area}=brand primary=fg`);
            assertEquals(
              hexOf(primaryFg),
              hexOf(bg),
              `${id}/${scheme} ${area}=brand primary-fg=bg`,
            );
            assertEquals(hexOf(ring), hexOf(fg), `${id}/${scheme} ${area}=brand ring=fg`);
            if (scheme === 'dark') {
              const [l, c] = oklchOf(bg);
              assert(l <= 0.345, `${id}/dark ${area}=brand lightness ${l} <= 0.34`);
              assert(c <= 0.105, `${id}/dark ${area}=brand chroma ${c} <= 0.1`);
            }
          }

          // Every registered pair (that passed in the unmodified theme) must pass inside the area.
          const baseScheme: 'light' | 'dark' = surface === 'light' || surface === 'dark'
            ? surface
            : surface === 'page'
            ? scheme
            : (oklchOf(colorOf(areaMap, scheme, 'fg')!)[0] > 0.5 ? 'dark' : 'light');
          const beforeBase = beforeRoot[baseScheme];
          for (const pair of themePairs) {
            if (pair.schemes && !pair.schemes.includes(baseScheme)) continue;
            const oldInk = colorOf(beforeBase, baseScheme, pair.foreground);
            const oldGround = paintedLayers(beforeBase, baseScheme, pair.background);
            if (!oldInk || !oldGround) continue;
            if (leastContrast(sourceOver(oldInk, oldGround), [oldGround]) < pair.minimum) continue;

            const ink = colorOf(areaMap, scheme, pair.foreground);
            const ground = paintedLayers(areaMap, scheme, pair.background);
            assert(
              ink && ground,
              `${id}/${scheme} ${area}=${surface} missing ${pair.foreground} or its background`,
            );
            const ratio = leastContrast(sourceOver(ink, ground), [ground]);
            if (ratio < pair.minimum) {
              pairFailures.push(
                `${id}/${scheme} ${area}=${surface} ${pair.foreground} on ${
                  pair.background.join('+')
                }: ${ratio.toFixed(2)}:1 < ${pair.minimum}:1`,
              );
            }
          }
        }
      }
    }
  }

  assertEquals(pairFailures, []);
});

Deno.test('no color role read by registry CSS keeps the page color when sidebar or topbar uses another color set', async () => {
  const allCss = await loadAllPresetCss();
  const registryRoot = new URL('../../registry/', import.meta.url);
  const cssFiles: URL[] = [];
  const scanDir = async (dir: URL): Promise<void> => {
    for await (const entry of Deno.readDir(dir)) {
      const child = new URL(entry.isDirectory ? `${entry.name}/` : entry.name, dir);
      if (entry.isDirectory) await scanDir(child);
      else if (entry.name.endsWith('.css')) cssFiles.push(child);
    }
  };
  await scanDir(registryRoot);
  const cssReadColorRoles = new Set<string>();
  for (const file of cssFiles) {
    const normalized = file.pathname;
    if (
      normalized.includes('/registry/theme/presets/') ||
      normalized.endsWith('/tokens.css') ||
      normalized.endsWith('/guest-tokens.css') ||
      normalized.endsWith('/theme-bridge.css')
    ) continue;
    const text = await Deno.readTextFile(file);
    for (const match of text.matchAll(/--ns-([a-z0-9-]+)/g)) {
      const role = match[1];
      if (roleRegistry.roles[`--ns-${role}`] === 'color') cssReadColorRoles.add(role);
    }
  }
  assert(cssReadColorRoles.size > 100, 'expected registry CSS to read > 100 color roles');

  const leaks: string[] = [];
  for (const { id, language } of TOKEN_PRESETS) {
    const css = allCss.get(id)!;
    const root = resolveCssSchemeTokens(css, id);

    // Check sidebar='dark' on a light page, and topbar='light' on a dark page.
    for (
      const [area, target, pageScheme] of [
        ['sidebar', 'dark', 'light'],
        ['topbar', 'light', 'dark'],
      ] as const
    ) {
      const result = generateBrandTheme({
        existingCss: css,
        preset: id,
        ...(area === 'sidebar' ? { sidebar: target } : { topbar: target }),
      });
      const areaMap = resolveAreaTokens(result.css, id, area, pageScheme);
      for (const role of cssReadColorRoles) {
        if (!belongsToTheme(role, target, language)) continue;
        const pageColor = colorOf(root[pageScheme], pageScheme, role);
        const targetColor = colorOf(root[target], target, role);
        const actualColor = colorOf(areaMap, pageScheme, role);
        if (!pageColor || !targetColor || !actualColor) continue;
        // For topbar-bg, transparent theme values are intentionally made opaque.
        if (area === 'topbar' && (role === 'topbar-bg' || role === 'studio-topbar-bg')) continue;
        if (hexAlphaOf(pageColor) === hexAlphaOf(targetColor)) continue;
        if (hexAlphaOf(actualColor) === hexAlphaOf(pageColor)) {
          leaks.push(
            `${id} ${area}=${target} on ${pageScheme}: --ns-${role} kept page color ${
              hexAlphaOf(pageColor)
            } instead of ${hexAlphaOf(targetColor)}`,
          );
        }
      }
    }
  }

  assertEquals(leaks, []);
});

Deno.test('area rules are idempotent, preserve CRLF, reset cleanly, and combine with brand/surface/error settings', async () => {
  const css = await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-cloud.css', import.meta.url),
  );
  const options = {
    preset: 'studio-cloud',
    primary: '#0f7a5a',
    gray: 'sand',
    ground: 'tinted' as const,
    sidebar: 'dark' as ThemeAreaSurface,
    topbar: 'brand' as ThemeAreaSurface,
    errors: 'magenta' as const,
  };

  const first = generateBrandTheme({ existingCss: css, ...options });
  const second = generateBrandTheme({ existingCss: first.css, ...options });
  assertEquals(second.css, first.css, 'running twice gives identical output');
  assertEquals(first.contrast.failures, []);
  assertEquals(checkTokensCssContrast(first.css, { preset: 'studio-cloud' }).failures, []);

  // CRLF preservation.
  const crlfInput = css.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n');
  const crlfResult = generateBrandTheme({ existingCss: crlfInput, ...options });
  assert(crlfResult.css.includes('\r\n'));
  assert(!crlfResult.css.replaceAll('\r\n', '').includes('\n'), 'no bare LF in CRLF output');

  // Reset strips the entire block cleanly.
  assertEquals(stripBrandThemeBlock(first.css), css.replaceAll('\r\n', '\n'));
  assertEquals(stripBrandThemeBlock(crlfResult.css), crlfInput);
});

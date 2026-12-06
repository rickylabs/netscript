import Color from 'npm:colorjs.io@0.5.2';
import { CONTROL_CONTRAST_MINIMUM, TEXT_CONTRAST_MINIMUM } from '../domain/contrast-contract.ts';
import {
  collectReferencedCustomProps,
  hexOf,
  resolveCssColorExpression,
  sourceOver,
} from './color-math.ts';
import { resolveCssSchemeTokens, type ResolvedSchemeMap } from './css-cascade.ts';
import type {
  CssContrastFailure,
  CssContrastMeasurement,
  CssTokenContrastReport,
  CssTokenScheme,
} from './theme-contract.ts';

const PACK_PREFIXES = [
  'studio',
  'bloom',
  'liquid',
  'cupertino',
  'fluent',
  'tactile',
  'pixel',
  'terminal',
] as const;

function ownedCssRole(name: string, scheme: CssTokenScheme, language?: string): boolean {
  const schemeMarker = name.match(/(?:^|-)(l|d)-/);
  if (schemeMarker && schemeMarker[1] !== (scheme === 'light' ? 'l' : 'd')) return false;
  if (name.startsWith('component-key-') && language !== 'terminal') return false;
  if (/^(?:state-disabled-.+|.+-disabled)$/.test(name)) return false;
  const pack = PACK_PREFIXES.find((prefix) => name.startsWith(`${prefix}-`));
  return !pack || pack === language;
}

function expandReferencedProps(
  roots: ReadonlySet<string>,
  customProps: Readonly<Record<string, string>>,
): Set<string> {
  const visited = new Set<string>(roots);
  const queue = [...roots];
  while (queue.length > 0) {
    const prop = queue.pop()!;
    const expr = customProps[prop];
    if (!expr) continue;
    for (const ref of collectReferencedCustomProps(expr)) {
      if (!visited.has(ref)) {
        visited.add(ref);
        queue.push(ref);
      }
    }
  }
  return visited;
}

function unresolvableReason(
  role: string,
  expr: string | undefined,
  selector: string | undefined,
): string {
  const raw = expr ?? '(missing)';
  const where = selector ? ` declared in selector "${selector}"` : '';
  return `cannot resolve --ns-${role} ("${raw}")${where}`;
}

/**
 * Evaluate WCAG AA contrast directly against an application's `assets/tokens.css`.
 *
 * Checks every active `*-fg` token against its base (and hover when present) at >= 4.5:1,
 * and checks the focus ring (`--ns-ring`) against both Light and Dark `bg` and `surface`
 * (plus `card` when present) at >= 3:1. Uses a fail-closed construct allowlist, evaluating
 * positive `@supports` and scheme-consistent `@media (prefers-color-scheme: ...)` blocks while
 * reporting `cannot verify` on any checked or referenced property declared in unsupported
 * selectors, nested rules, `!important`, escaped/non-canonical property names, or other at-rules.
 */
export function checkTokensCssContrast(css: string): CssTokenContrastReport {
  const resolved = resolveCssSchemeTokens(css);
  const results: CssContrastMeasurement[] = [];
  const failures: CssContrastFailure[] = [];
  const checkedCustomProps = new Set<string>();
  const failedKeys = new Set<string>();

  const recordFailure = (entry: CssContrastMeasurement): void => {
    results.push(entry);
    const key = `${entry.scheme}/${entry.pair}/${entry.reason ?? ''}`;
    if (!failedKeys.has(key)) {
      failedKeys.add(key);
      failures.push({
        scheme: entry.scheme,
        pair: entry.pair,
        foregroundRole: entry.foregroundRole,
        backgroundRole: entry.backgroundRole,
        foreground: entry.foreground,
        background: entry.background,
        ratio: entry.ratio,
        minimum: entry.minimum,
        ...(entry.reason ? { reason: entry.reason } : {}),
      });
    }
  };

  const evaluateScheme = (
    scheme: CssTokenScheme,
    map: ResolvedSchemeMap,
    baseMap?: ResolvedSchemeMap,
  ): void => {
    const tokens = map.nsTokens;
    const customProps = map.customProps;
    const selectors = map.selectors;
    checkedCustomProps.add('--ns-bg');
    const groundExpr = tokens.bg;
    const ground = groundExpr
      ? resolveCssColorExpression(groundExpr, customProps, scheme)
      : undefined;
    if (!ground || Number(ground.alpha) < 1) {
      const reason = !ground
        ? unresolvableReason('bg', groundExpr, selectors['--ns-bg'])
        : `cannot resolve opaque --ns-bg ("${groundExpr}") declared in selector "${
          selectors['--ns-bg'] ?? ':root'
        }"`;
      recordFailure({
        scheme,
        pair: 'fg/bg',
        foregroundRole: 'fg',
        backgroundRole: 'bg',
        foreground: tokens.fg ?? '(missing)',
        background: groundExpr ?? '(missing)',
        ratio: 0,
        minimum: TEXT_CONTRAST_MINIMUM,
        passed: false,
        reason,
      });
      return;
    }

    const seenPairs = new Set<string>();
    const measurePair = (
      foregroundRole: string,
      backgroundRole: string,
      minimum: number,
    ): void => {
      const pair = `${foregroundRole}/${backgroundRole}`;
      if (seenPairs.has(pair)) return;
      seenPairs.add(pair);
      checkedCustomProps.add(`--ns-${foregroundRole}`);
      checkedCustomProps.add(`--ns-${backgroundRole}`);

      if (baseMap) {
        const fgSame = baseMap.nsTokens[foregroundRole] === tokens[foregroundRole];
        const bgSame = baseMap.nsTokens[backgroundRole] === tokens[backgroundRole];
        if (fgSame && bgSame) return;
      }

      const fgExpr = tokens[foregroundRole];
      const bgExpr = tokens[backgroundRole];
      const fgRaw = fgExpr ? resolveCssColorExpression(fgExpr, customProps, scheme) : undefined;
      const bgRaw = bgExpr ? resolveCssColorExpression(bgExpr, customProps, scheme) : undefined;

      if (!fgRaw || !bgRaw) {
        const reasons: string[] = [];
        if (!fgRaw) {
          reasons.push(
            unresolvableReason(foregroundRole, fgExpr, selectors[`--ns-${foregroundRole}`]),
          );
        }
        if (!bgRaw) {
          reasons.push(
            unresolvableReason(backgroundRole, bgExpr, selectors[`--ns-${backgroundRole}`]),
          );
        }
        recordFailure({
          scheme,
          pair,
          foregroundRole,
          backgroundRole,
          foreground: fgRaw ? hexOf(sourceOver(fgRaw, ground)) : (fgExpr ?? '(missing)'),
          background: bgRaw ? hexOf(sourceOver(bgRaw, ground)) : (bgExpr ?? '(missing)'),
          ratio: 0,
          minimum,
          passed: false,
          reason: reasons.join('; '),
        });
        return;
      }

      const paintedBg = sourceOver(bgRaw, ground);
      const paintedFg = sourceOver(fgRaw, paintedBg);
      const ratio = Color.contrast(paintedBg, paintedFg, 'WCAG21');
      const passed = ratio >= minimum;
      const entry: CssContrastMeasurement = {
        scheme,
        pair,
        foregroundRole,
        backgroundRole,
        foreground: hexOf(paintedFg),
        background: hexOf(paintedBg),
        ratio,
        minimum,
        passed,
      };
      if (passed) {
        results.push(entry);
      } else {
        recordFailure(entry);
      }
    };

    if (tokens.fg !== undefined) {
      for (const bg of ['bg', 'surface', 'card']) {
        if (tokens[bg] !== undefined) measurePair('fg', bg, TEXT_CONTRAST_MINIMUM);
      }
    }
    if (tokens['muted-fg'] !== undefined) {
      for (const bg of ['bg', 'surface', 'card', 'muted']) {
        if (tokens[bg] !== undefined) measurePair('muted-fg', bg, TEXT_CONTRAST_MINIMUM);
      }
    }

    for (const name of Object.keys(tokens).sort()) {
      if (!name.endsWith('-fg') || name === 'muted-fg') continue;
      if (!ownedCssRole(name, scheme, resolved.context.language)) continue;
      const base = name.slice(0, -'-fg'.length);
      if (tokens[base] !== undefined) measurePair(name, base, TEXT_CONTRAST_MINIMUM);
      if (tokens[`${base}-bg`] !== undefined) {
        measurePair(name, `${base}-bg`, TEXT_CONTRAST_MINIMUM);
      }
      if (tokens[`${base}-hover`] !== undefined) {
        measurePair(name, `${base}-hover`, TEXT_CONTRAST_MINIMUM);
      }
    }

    checkedCustomProps.add('--ns-ring');
    if (tokens.ring === undefined) {
      recordFailure({
        scheme,
        pair: 'ring/bg',
        foregroundRole: 'ring',
        backgroundRole: 'bg',
        foreground: '(missing)',
        background: hexOf(ground),
        ratio: 0,
        minimum: CONTROL_CONTRAST_MINIMUM,
        passed: false,
        reason: 'cannot resolve --ns-ring ("(missing)")',
      });
    } else {
      for (const bg of ['bg', 'surface', 'card']) {
        if (tokens[bg] !== undefined) measurePair('ring', bg, CONTROL_CONTRAST_MINIMUM);
      }
    }
  };

  evaluateScheme('light', resolved.light);
  evaluateScheme('dark', resolved.dark);
  if (resolved.lightMediaVariant) {
    evaluateScheme('light', resolved.lightMediaVariant, resolved.light);
  }
  if (resolved.darkMediaVariant) {
    evaluateScheme('dark', resolved.darkMediaVariant, resolved.dark);
  }

  // Expand checked properties to include any custom properties transitively referenced via `var()`.
  const allCheckedProps = new Set<string>([
    ...expandReferencedProps(checkedCustomProps, resolved.light.customProps),
    ...expandReferencedProps(checkedCustomProps, resolved.dark.customProps),
    ...(resolved.lightMediaVariant
      ? expandReferencedProps(checkedCustomProps, resolved.lightMediaVariant.customProps)
      : []),
    ...(resolved.darkMediaVariant
      ? expandReferencedProps(checkedCustomProps, resolved.darkMediaVariant.customProps)
      : []),
  ]);

  const isCheckedProperty = (canonicalProp: string): boolean => {
    if (allCheckedProps.has(canonicalProp)) return true;
    if (canonicalProp.startsWith('--ns-') && canonicalProp.endsWith('-fg')) {
      const base = canonicalProp.slice('--ns-'.length, -'-fg'.length);
      return resolved.light.nsTokens[base] !== undefined ||
        resolved.dark.nsTokens[base] !== undefined ||
        resolved.light.nsTokens[`${base}-bg`] !== undefined ||
        resolved.dark.nsTokens[`${base}-bg`] !== undefined;
    }
    return false;
  };

  for (const entry of resolved.unverifiableDeclarations) {
    if (!isCheckedProperty(entry.canonicalProperty)) continue;
    const role = entry.canonicalProperty.startsWith('--ns-')
      ? entry.canonicalProperty.slice('--ns-'.length)
      : entry.canonicalProperty;
    const minimum = role === 'ring' ? CONTROL_CONTRAST_MINIMUM : TEXT_CONTRAST_MINIMUM;
    const declaredAs = entry.property !== entry.canonicalProperty
      ? ` (declared as "${entry.property}")`
      : '';
    recordFailure({
      scheme: 'light',
      pair: `${role}/unverifiable`,
      foregroundRole: role,
      backgroundRole: 'bg',
      foreground: entry.value,
      background: resolved.light.nsTokens.bg ?? '(unknown)',
      ratio: 0,
      minimum,
      passed: false,
      reason:
        `cannot verify ${entry.canonicalProperty}${declaredAs} ("${entry.value}") in selector "${entry.selector}" (${entry.construct})`,
    });
  }

  return {
    checks: results.length,
    passed: results.length - failures.length,
    results,
    failures,
  };
}

/** Throw a clear, actionable diagnostic when `checkTokensCssContrast` reports any AA failure. */
export function assertTokensCssContrast(report: CssTokenContrastReport): void {
  if (report.failures.length === 0) return;
  const details = report.failures.slice(0, 12).map((failure) =>
    failure.reason
      ? `  - [${failure.scheme}] ${failure.pair}: ${failure.reason}`
      : `  - [${failure.scheme}] --ns-${failure.foregroundRole} (${failure.foreground}) on --ns-${failure.backgroundRole} (${failure.background}): ${
        failure.ratio.toFixed(2)
      }:1 < ${failure.minimum}:1`
  );
  throw new Error(
    `WCAG AA contrast check failed (${report.failures.length} of ${report.checks} pairs):\n${
      details.join('\n')
    }`,
  );
}

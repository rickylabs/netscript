import Color from 'npm:colorjs.io@0.5.2';
import { CONTROL_CONTRAST_MINIMUM, TEXT_CONTRAST_MINIMUM } from '../domain/contrast-contract.ts';
import { scanAppRegionConflicts } from './app-css-conflicts.ts';
import {
  collectReferencedCustomProps,
  hexOf,
  resolveCssColorExpression,
  sourceOver,
  type VarResolutionBudget,
} from './color-math.ts';
import { evaluateGeneratedMatrix, type ResolvedSchemeMap } from './css-cascade.ts';
import {
  resolveActivePresetContext,
  type SegmentedTokensCss,
  segmentTokensCss,
} from './generated-blocks.ts';
import type {
  CheckTokensCssContrastOptions,
  CssContrastFailure,
  CssContrastMeasurement,
  CssTokenContrastReport,
  CssTokenScheme,
  GeneratedCssRule,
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

const CORE_CHECKED_PROPS = [
  '--ns-bg',
  '--ns-fg',
  '--ns-surface',
  '--ns-card',
  '--ns-card-fg',
  '--ns-muted',
  '--ns-muted-fg',
  '--ns-primary',
  '--ns-primary-fg',
  '--ns-primary-hover',
  '--ns-ring',
] as const;

/** Whether a role counts in this scheme and design language. */
export function belongsToTheme(name: string, scheme: CssTokenScheme, language?: string): boolean {
  const schemeMarker = name.match(/(?:^|-)(l|d)-/);
  if (schemeMarker && schemeMarker[1] !== (scheme === 'light' ? 'l' : 'd')) return false;
  if (name.startsWith('component-key-') && language !== 'terminal') return false;
  const pack = PACK_PREFIXES.find((prefix) => name.startsWith(`${prefix}-`));
  return !pack || pack === language;
}

function expandTransitiveCheckedProps(
  roots: ReadonlySet<string>,
  generatedRules: readonly GeneratedCssRule[],
): Set<string> {
  const graph = new Map<string, Set<string>>();
  for (const rule of generatedRules) {
    for (const [role, value] of Object.entries(rule.nsDeclarations)) {
      const prop = `--ns-${role}`;
      const refs = collectReferencedCustomProps(value);
      if (refs.length === 0) continue;
      const set = graph.get(prop) ?? new Set<string>();
      for (const ref of refs) set.add(ref);
      graph.set(prop, set);
    }
  }
  const visited = new Set<string>(roots);
  const queue = [...roots];
  while (queue.length > 0) {
    const prop = queue.pop()!;
    const refs = graph.get(prop);
    if (!refs) continue;
    for (const ref of refs) {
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

function snapshotSignature(scheme: CssTokenScheme, map: ResolvedSchemeMap): string {
  const entries = Object.entries(map.nsTokens).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return `${scheme}|${entries.map(([k, v]) => `${k}=${v}`).join(';')}`;
}

/**
 * Evaluate WCAG AA contrast on NetScript-generated theme blocks in `assets/tokens.css`.
 *
 * Parses generated blocks (managed preset block and `ui:theme` brand block) strictly against
 * NetScript's emitted grammar, checks every active `*-fg` foreground pairing (>= 4.5:1) and
 * focus ring (`--ns-ring`) against `bg`, `surface`, and `card` (>= 3:1) across the full
 * `(data-scheme × prefers-color-scheme × @supports)` matrix, and scans any app-owned CSS outside
 * the generated blocks conservatively, reporting `cannot verify` on checked-token conflicts,
 * escaped `--` identifiers, `@import`, or disallowed body-less at-rules.
 */
export function checkTokensCssContrast(
  css: string,
  options?: CheckTokensCssContrastOptions,
): CssTokenContrastReport {
  return checkSegmentedTokensCssContrast(segmentTokensCss(css), options);
}

/** Evaluate WCAG AA contrast from an already-segmented token stylesheet. */
export function checkSegmentedTokensCssContrast(
  segmented: SegmentedTokensCss,
  options?: CheckTokensCssContrastOptions,
): CssTokenContrastReport {
  const results: CssContrastMeasurement[] = [];
  const failures: CssContrastFailure[] = [];
  const checkedCustomProps = new Set<string>(CORE_CHECKED_PROPS);
  const failedKeys = new Set<string>();
  const passResultIndex = new Map<string, number>();

  const recordFailure = (entry: CssContrastMeasurement): void => {
    const key = `${entry.scheme}/${entry.pair}/${entry.reason ?? ''}`;
    if (failedKeys.has(key)) return;
    failedKeys.add(key);
    const pairKey = `${entry.scheme}/${entry.pair}`;
    const existingPassIdx = passResultIndex.get(pairKey);
    if (existingPassIdx !== undefined) {
      // Replace an earlier passing measurement from another matrix cell with this failure.
      results[existingPassIdx] = entry;
      passResultIndex.delete(pairKey);
    } else {
      results.push(entry);
    }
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
  };

  for (const violation of segmented.violations) {
    const role = violation.token?.startsWith('--ns-')
      ? violation.token.slice('--ns-'.length)
      : (violation.token ?? 'tokens');
    recordFailure({
      scheme: 'light',
      pair: `${role}/generated`,
      foregroundRole: role,
      backgroundRole: 'bg',
      foreground: '(unverifiable)',
      background: '(unknown)',
      ratio: 0,
      minimum: role === 'ring' ? CONTROL_CONTRAST_MINIMUM : TEXT_CONTRAST_MINIMUM,
      passed: false,
      reason: violation.reason,
    });
  }

  const { context, violation: presetViolation } = resolveActivePresetContext(
    segmented.generatedRules,
    options?.preset,
  );
  if (presetViolation) {
    recordFailure({
      scheme: 'light',
      pair: 'preset/generated',
      foregroundRole: 'preset',
      backgroundRole: 'bg',
      foreground: options?.preset ?? '(conflicting)',
      background: '(unknown)',
      ratio: 0,
      minimum: TEXT_CONTRAST_MINIMUM,
      passed: false,
      reason: presetViolation.reason,
    });
  }

  const cells = evaluateGeneratedMatrix(segmented.generatedRules, context);
  const evaluatedSnapshots = new Set<string>();
  const failedPairs = new Set<string>();

  const evaluateMap = (scheme: CssTokenScheme, map: ResolvedSchemeMap, cellLabel: string): void => {
    const tokens = map.nsTokens;
    const customProps = map.customProps;
    const selectors = map.selectors;
    const resolvedVarMemo = new Map<string, Color | null>();
    const resolvedRoleCache = new Map<
      string,
      { readonly color: Color | undefined; readonly exceeded?: string }
    >();
    const resolveRoleColor = (
      role: string,
    ): { readonly color: Color | undefined; readonly exceeded?: string } => {
      const cached = resolvedRoleCache.get(role);
      if (cached !== undefined) return cached;
      const expr = tokens[role];
      if (!expr) {
        const empty = { color: undefined };
        resolvedRoleCache.set(role, empty);
        return empty;
      }
      const budget: VarResolutionBudget = { visits: 0 };
      const color = resolveCssColorExpression(
        expr,
        customProps,
        scheme,
        new Set(),
        resolvedVarMemo,
        budget,
      );
      const result = budget.exceeded ? { color: undefined, exceeded: budget.exceeded } : { color };
      resolvedRoleCache.set(role, result);
      return result;
    };
    checkedCustomProps.add('--ns-bg');
    const groundExpr = tokens.bg;
    const groundRes = resolveRoleColor('bg');
    const ground = groundRes.color;
    if (!ground || Number(ground.alpha) < 1) {
      const reason = groundRes.exceeded
        ? `cannot verify --ns-bg (${groundRes.exceeded})`
        : !ground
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
        reason: `${reason} (${cellLabel})`,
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

      const fgExpr = tokens[foregroundRole];
      const bgExpr = tokens[backgroundRole];
      const fgRes = resolveRoleColor(foregroundRole);
      const bgRes = resolveRoleColor(backgroundRole);
      const fgRaw = fgRes.color;
      const bgRaw = bgRes.color;

      if (!fgRaw || !bgRaw) {
        const reasons: string[] = [];
        if (!fgRaw) {
          reasons.push(
            fgRes.exceeded
              ? `cannot verify --ns-${foregroundRole} (${fgRes.exceeded})`
              : unresolvableReason(foregroundRole, fgExpr, selectors[`--ns-${foregroundRole}`]),
          );
        }
        if (!bgRaw) {
          reasons.push(
            bgRes.exceeded
              ? `cannot verify --ns-${backgroundRole} (${bgRes.exceeded})`
              : unresolvableReason(backgroundRole, bgExpr, selectors[`--ns-${backgroundRole}`]),
          );
        }
        failedPairs.add(`${scheme}/${pair}`);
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
          reason: `${reasons.join('; ')} (${cellLabel})`,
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
        const passKey = `${scheme}/${pair}`;
        if (!failedPairs.has(passKey) && !passResultIndex.has(passKey)) {
          passResultIndex.set(passKey, results.length);
          results.push(entry);
        }
      } else {
        failedPairs.add(`${scheme}/${pair}`);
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
      // Inactive controls have no minimum.
      if (/^(?:state-disabled-.+|.+-disabled)$/.test(name)) continue;
      if (!belongsToTheme(name, scheme, context.language)) continue;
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
        reason: `cannot resolve --ns-ring ("(missing)") (${cellLabel})`,
      });
    } else {
      for (const bg of ['bg', 'surface', 'card']) {
        if (tokens[bg] !== undefined) measurePair('ring', bg, CONTROL_CONTRAST_MINIMUM);
      }
    }
  };

  if (segmented.generatedRules.length > 0 && !presetViolation) {
    for (const cell of cells) {
      const sig = snapshotSignature(cell.effectiveScheme, cell.map);
      if (evaluatedSnapshots.has(sig)) continue;
      evaluatedSnapshots.add(sig);
      evaluateMap(cell.effectiveScheme, cell.map, cell.label);
    }
  } else if (segmented.violations.length === 0 && !presetViolation) {
    // Empty stylesheet with no generated rules -> fail closed on missing ground.
    evaluateMap('light', { nsTokens: {}, customProps: {}, selectors: {} }, 'empty');
  }

  // Transitive closure of checked tokens through `var()` inside generated blocks.
  const allCheckedProps = expandTransitiveCheckedProps(
    checkedCustomProps,
    segmented.generatedRules,
  );
  for (const region of segmented.appRegions) {
    const conflicts = scanAppRegionConflicts(region.text, region.startLine, allCheckedProps);
    for (const conflict of conflicts) {
      const role = conflict.token.startsWith('--ns-')
        ? conflict.token.slice('--ns-'.length)
        : conflict.token;
      const minimum = role === 'ring' ? CONTROL_CONTRAST_MINIMUM : TEXT_CONTRAST_MINIMUM;
      recordFailure({
        scheme: 'light',
        pair: `${role}/app-css`,
        foregroundRole: role,
        backgroundRole: 'bg',
        foreground: conflict.token,
        background: '(app-css)',
        ratio: 0,
        minimum,
        passed: false,
        reason: conflict.reason,
      });
    }
  }

  return {
    checks: results.length,
    passed: results.filter((row) => row.passed).length,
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

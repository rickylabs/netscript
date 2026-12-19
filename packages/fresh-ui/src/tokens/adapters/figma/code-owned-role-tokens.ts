import {
  type DesignToken,
  tokenAlias,
  type TokenDocument,
  type TokenPreset,
} from '../../domain/token-contract.ts';
import {
  CHART_CATEGORICAL_EXTENSION,
  CHART_DIVERGING_POLES,
  CHART_DIVERGING_WEIGHTS,
  CHART_HEATMAP_WEIGHTS,
  CHART_NEUTRAL_WEIGHTS,
  CHART_SEQUENTIAL_INK_WEIGHT,
  CHART_SEQUENTIAL_WEIGHTS,
  chartSequentialAnchor,
  CODE_OWNED_MOTION_ROLES,
  MONOSPACE_NUMBER_PRESETS,
  UPPERCASE_BADGE_PRESETS,
  UPPERCASE_LABEL_PRESETS,
} from './code-owned-roles.ts';

/** Importer callbacks that lift a literal into a primitive and register an exported role. */
export interface CodeOwnedRoleSink {
  /** Return the primitive path for a literal, reusing an identical one. */
  lift(token: DesignToken): string;
  /** Register the role with its DTCG type and reference category. */
  role(name: string, token: DesignToken, category: readonly string[]): void;
}

/** Add the enter, exit and settle motion roles to one preset context. */
export function addMotionRoles(values: TokenDocument, sink: CodeOwnedRoleSink): void {
  for (const motion of CODE_OWNED_MOTION_ROLES) {
    const literal: DesignToken = {
      $type: motion.type,
      $value: typeof motion.value === 'number'
        ? { value: motion.value, unit: 'ms' }
        : [...motion.value],
      $description: motion.description,
      ...(motion.linear ? { $extensions: { netscript: { linear: [...motion.linear] } } } : {}),
    };
    values[motion.name] = tokenAlias(sink.lift(literal), literal.$type);
    sink.role(motion.name, literal, ['motion', motion.name]);
  }
}

/** Add the font role of counts, record ids and durations to one preset context. */
export function addNumberFontRole(
  values: TokenDocument,
  scheme: 'light' | 'dark',
  preset: TokenPreset,
  sink: CodeOwnedRoleSink,
): void {
  const source = MONOSPACE_NUMBER_PRESETS.has(preset.id) ? 'font-mono' : 'font-data';
  const token = tokenAlias(`context.${scheme}.${source}`, 'fontFamily');
  values['font-number'] = token;
  sink.role('font-number', token, ['semantic', 'font-number']);
}

/**
 * Add the label and badge case roles to one preset context. DTCG has no text case type, so the
 * token is the number 1 or 0 and carries its `text-transform` keyword as the CSS value.
 */
export function addLabelRoles(
  values: TokenDocument,
  scheme: 'light' | 'dark',
  preset: TokenPreset,
  sink: CodeOwnedRoleSink,
): void {
  for (
    const [name, presets] of [
      ['label-case', UPPERCASE_LABEL_PRESETS],
      ['badge-case', UPPERCASE_BADGE_PRESETS],
    ] as const
  ) {
    const uppercase = presets.has(preset.id);
    const literal: DesignToken = {
      $type: 'number',
      $value: uppercase ? 1 : 0,
      $description:
        'Text case of small labels and badges: 1 is uppercase, 0 keeps the written case.',
      $extensions: { netscript: { css: uppercase ? 'uppercase' : 'none' } },
    };
    values[name] = tokenAlias(sink.lift(literal), literal.$type);
    sink.role(name, literal, ['semantic', name]);
  }
  if (UPPERCASE_LABEL_PRESETS.has(preset.id)) return;
  // Wide tracking belongs to uppercase labels; sentence case uses the tracking of the theme.
  for (const name of ['tracking-wide', 'label-tracking']) {
    values[name] = tokenAlias(`context.${scheme}.tracking-label`, 'dimension');
  }
}

/** Add categorical slots 6–8, the chart neutrals and the derived ramps to one preset context. */
export function addChartRoles(
  values: TokenDocument,
  scheme: 'light' | 'dark',
  preset: TokenPreset,
  sink: CodeOwnedRoleSink,
): void {
  const path = (name: string): string => {
    if (!values[name]) throw new Error(`Missing chart role source: ${preset.id}/${name}`);
    return `context.${scheme}.${name}`;
  };
  const set = (name: string, token: DesignToken): void => {
    values[name] = token;
    sink.role(name, token, ['semantic', name]);
  };
  const alias = (name: string, target: string): void =>
    set(name, tokenAlias(path(target), 'color'));
  const mix = (
    name: string,
    color: string,
    other: string,
    weight: number,
    space: 'srgb' | 'oklab',
  ): void =>
    set(
      name,
      tokenAlias(path(color), 'color', {
        derive: { kind: 'mix', color: path(color), with: path(other), weight, space },
      }),
    );
  const slots = CHART_CATEGORICAL_EXTENSION[preset.id];
  if (!slots || slots.length !== 3) throw new Error(`Missing chart slots 6-8: ${preset.id}`);
  slots.forEach(([hue, light, dark], index) => {
    alias(`chart-${index + 6}`, `${hue}-${scheme === 'light' ? light : dark}`);
  });
  for (const [name, weight] of Object.entries(CHART_NEUTRAL_WEIGHTS)) {
    mix(name, 'fg', 'bg', weight, 'srgb');
  }
  alias('chart-threshold', 'muted-fg');
  // Backing stroke under the threshold line, so it separates from every mark it crosses.
  alias('chart-threshold-halo', 'card');
  alias('chart-tooltip-bg', 'tooltip-bg');
  alias('chart-tooltip-fg', 'tooltip-fg');
  const anchor = chartSequentialAnchor(preset);
  CHART_SEQUENTIAL_WEIGHTS.forEach((weight, index) => {
    mix(`chart-sequential-${index + 1}`, anchor, 'bg', weight, 'oklab');
  });
  alias('chart-sequential-6', anchor);
  mix('chart-sequential-7', anchor, 'fg', CHART_SEQUENTIAL_INK_WEIGHT, 'oklab');
  alias('chart-heatmap-0', 'chart-track');
  CHART_HEATMAP_WEIGHTS.forEach((weight, index) => {
    mix(`chart-heatmap-${index + 1}`, anchor, 'bg', weight, 'oklab');
  });
  alias('chart-heatmap-4', 'chart-sequential-6');
  alias('chart-heatmap-5', 'chart-sequential-7');
  const [low, high] = CHART_DIVERGING_POLES[scheme];
  alias('chart-diverging-1', low);
  alias('chart-diverging-7', high);
  CHART_DIVERGING_WEIGHTS.forEach((weight, index) => {
    mix(`chart-diverging-${index + 2}`, 'chart-diverging-1', 'chart-diverging-4', weight, 'oklab');
    mix(`chart-diverging-${6 - index}`, 'chart-diverging-7', 'chart-diverging-4', weight, 'oklab');
  });
}

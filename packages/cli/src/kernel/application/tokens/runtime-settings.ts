import {
  CHART_RULES,
  type ChartChoices,
  chartSettings,
  THEME_SETTINGS,
} from '@netscript/fresh-ui/token-config';
import { UI_DEFAULT_ICON_LIBRARY, type UiConfig } from '../../domain/ui/ui-config.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import { resolveContainedPath } from '../paths/path-containment.ts';

const iconSets = THEME_SETTINGS.find((rule) => rule.name === 'icons')!.values!;
const generated =
  '// Generated from components.json by NetScript. Change the theme with ui:theme or ui:apply.';

/** Keep runtime choices even when the app has no CSS overrides. */
export function chartChoices(settings: ChartChoices = {}): ChartChoices {
  return Object.fromEntries(
    CHART_RULES.flatMap(({ name }) => settings[name] ? [[name, settings[name]]] : []),
  );
}

/** Validate an icon set before placing its id in the app shell. */
export function iconLibrary(name: string): string {
  if (iconSets.includes(name)) return name;
  throw new Error(`Unknown icon set "${name}". Choose ${iconSets.join(', ')}.`);
}

/** Emit only data. Older apps can use the icon setting before installing the chart package. */
export function runtimeSettings(config: Pick<UiConfig, 'iconLibrary' | 'settings'>): string {
  const icons = iconSets.includes(config.iconLibrary)
    ? config.iconLibrary
    : UI_DEFAULT_ICON_LIBRARY;
  const { forms, ...settings } = chartSettings(config.settings ?? {});
  // Keys and values come only from the chart package's enumerations.
  const entries = (values: Record<string, string>, indent: string) =>
    Object.entries(values).map(([key, value]) => `${indent}${key}: '${value}',`);
  const lines = entries(settings, '  ');
  if (forms) lines.push('  forms: {', ...entries(forms, '    '), '  },');
  const charts = lines.length ? ['{', ...lines, '}'].join('\n') : '{}';
  return `${generated}\nexport const icons = '${icons}';\nexport const charts = ${charts} as const;\n`;
}

/** Stage the settings with the other theme writes, respecting the app's lib alias. */
export async function stageRuntimeSettings(
  root: string,
  config: UiConfig,
  fs: FileSystemPort,
): Promise<string | undefined> {
  const target = `${config.aliases.lib}/theme/settings.ts`;
  const { path } = await resolveContainedPath(root, target, { fs });
  const next = runtimeSettings(config);
  if (await fs.exists(path)) {
    const source = await fs.readFile(path);
    if (source === next) return;
    if (!source.startsWith(generated)) {
      throw new Error(
        `Move your code out of ${target} before applying the theme. NetScript writes the icon and chart settings there.`,
      );
    }
  }
  await fs.writeFile(path, next);
  return target;
}

/** Validate repeated --chart name=value options against the theme code. */
export function parseChartOptions(options: readonly string[]): ChartChoices {
  const result: Record<string, string> = {};
  for (const option of options) {
    const [key, value, extra] = option.split('=');
    const rule = CHART_RULES.find(({ name }) => name === 'chart-' + key);
    if (!rule || !value || extra !== undefined || !rule.values.includes(value)) {
      throw new Error(
        `Invalid --chart "${option}". ${
          rule
            ? `Choose ${key}= followed by ${rule.values.join(', ')}.`
            : 'Use a setting or question, for example marks=ticks or time=bars.'
        }`,
      );
    }
    result[rule.name] = value;
  }
  return result;
}

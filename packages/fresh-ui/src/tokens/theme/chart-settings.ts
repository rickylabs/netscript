import { CHART_QUESTIONS, CHART_SETTINGS, type ChartSettings } from '@netscript/charts/questions';

/** Chart choices in a theme code, with one key per question or setting. */
export type ChartChoices = {
  readonly [Key in `chart-${keyof typeof CHART_SETTINGS | keyof typeof CHART_QUESTIONS}`]?: string;
};

/** The chart package owns the list of forms and the allowed values of each setting. */
export const CHART_RULES: readonly {
  readonly name: keyof ChartChoices;
  readonly values: readonly string[];
}[] = Object.entries({ ...CHART_SETTINGS, ...CHART_QUESTIONS }).map(
  ([key, values]) => ({ name: `chart-${key}` as keyof ChartChoices, values }),
);

/** Convert the chart choices of a theme code to the settings of ChartProvider. */
export function chartSettings(choices: ChartChoices): ChartSettings {
  const settings: Record<string, string> = {};
  const forms: Record<string, string> = {};
  for (const { name, values } of CHART_RULES) {
    const value = choices[name];
    if (!value || !values.some((option) => option === value)) continue;
    const key = name.slice('chart-'.length);
    if (Object.hasOwn(CHART_QUESTIONS, key)) forms[key] = value;
    else settings[key] = value;
  }
  return { ...settings, ...(Object.keys(forms).length ? { forms } : {}) };
}

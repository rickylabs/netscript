import { assertEquals } from '@std/assert';
import {
  CHART_RULES,
  type ChartSettings as ThemeCharts,
  chartSettings,
} from '@netscript/fresh-ui/token-config';
import { CHART_QUESTIONS, CHART_SETTINGS, type ChartSettings } from '../src/domain/questions.ts';

Deno.test('theme codes and the chart package agree on every setting and form', () => {
  const options = { ...CHART_SETTINGS, ...CHART_QUESTIONS };
  assertEquals<unknown>(
    CHART_RULES,
    Object.entries(options).map(([key, values]) => ({
      name: 'chart-' + key,
      values,
    })),
  );
  for (const [key, values] of Object.entries(options)) {
    for (const value of values) {
      const settings: ChartSettings = chartSettings({ ['chart-' + key]: value });
      // The compiler compares the names in both directions.
      settings satisfies ThemeCharts;
      assertEquals(
        settings,
        Object.hasOwn(CHART_QUESTIONS, key) ? { forms: { [key]: value } } : { [key]: value },
      );
    }
  }
});

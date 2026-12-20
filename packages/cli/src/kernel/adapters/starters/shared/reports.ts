import { replaceOnce } from '../edit-source.ts';
import { TEMPLATE_KEYS, type TemplateKey } from '../../../assets/manifest.ts';

/** Parts of the pages that show a report. The starter brings `ReportDays` in its contract. */
export const reportFiles = (app: string): readonly (readonly [string, TemplateKey])[] => [
  [`apps/${app}/assets/reports.css`, TEMPLATE_KEYS.starterReportCss],
  [`apps/${app}/routes/(_components)/measure-picker.tsx`, TEMPLATE_KEYS.starterMeasurePicker],
  [`apps/${app}/lib/figures.ts`, TEMPLATE_KEYS.starterFigures],
  [`apps/${app}/routes/(_components)/report-parts.tsx`, TEMPLATE_KEYS.starterReportParts],
  [`apps/${app}/routes/(_components)/report-period.tsx`, TEMPLATE_KEYS.starterReportPeriod],
];

/** The server links chart sheets before Tailwind. Keep its reset below the chart controls. */
export const reportLayers = (source: string): string =>
  replaceOnce(
    source,
    "        <meta charSet='utf-8' />",
    "        <meta charSet='utf-8' />\n" +
      '        <style>@layer theme, base, ns-chart, components, utilities;</style>',
  );

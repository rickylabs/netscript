import type { ChartProps } from '../domain/root.ts';
import { numberFormat } from '../model/axes/formats.ts';
import { DASH, type NumberTexts, numberTexts } from '../model/axes/number-texts.ts';
import { useSharedSettings } from './settings.ts';

/** The numbers of a chart as text. */
export interface FigureTexts extends NumberTexts {
  readonly locale: string;
  /** A part of a whole, such as `42%`. Nothing, and a dash, when there is no part. */
  percent(part: number | null, digits?: number): string;
  /** A number of rows or a place, without the format of the values. */
  count(value: number): string;
  /** A difference with its sign. */
  signed(value: number): string;
}

/** Write numbers in the language of the chart, or of the app. */
export function useTexts(
  { locale: own, format }: Pick<ChartProps, 'locale' | 'format'>,
): FigureTexts {
  const shared = useSharedSettings();
  const locale = own ?? shared.locale ?? 'en';
  return {
    ...numberTexts(locale, format ?? {}),
    locale,
    percent(part, digits = 0) {
      if (part === null) return DASH;
      // A small part is not "0%", and a part with something missing is not "100%".
      const near = Math.min(Math.abs(part), Math.abs(1 - part));
      return numberFormat(locale, {
        style: 'percent',
        maximumFractionDigits: near && near < 0.01
          ? Math.min(Math.ceil(-Math.log10(near)) - 2, 4)
          : digits,
      }).format(part);
    },
    count: (value) => numberFormat(locale).format(value),
    signed: (value) =>
      numberFormat(locale, { ...format, signDisplay: 'exceptZero' }).format(value)
        .replace('-', '−'),
  };
}

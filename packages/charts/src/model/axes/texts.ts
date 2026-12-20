import { readNumber } from '../../domain/rows.ts';
import { countsDays, type TimeTick } from './time-ticks.ts';

const MINUTE = 60_000;
const DAY = 86_400_000;

/** Stands for a missing value. A missing value is never zero. */
export const DASH = '–';

const formats = new Map<string, Intl.NumberFormat>();

/** A format for numbers. Every chart of a page uses the same ones, because they are slow to make. */
export function numberFormat(
  locale: string,
  options?: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  const name = JSON.stringify([locale, options]);
  const format = formats.get(name) ?? new Intl.NumberFormat(locale, options);
  formats.set(name, format);
  return format;
}

/** The most decimal places that every browser can write. */
const MOST_DIGITS = 20;

/** How many decimal places a decimal number has as text, also in a form such as `1.5e-7`. */
export function digitsOf(text: string): number {
  const [, decimals = '', power = '0'] = /^[^.e]*\.?(\d*)(?:e([+-]?\d+))?$/i.exec(text) ?? [];
  return Math.min(Math.max(decimals.length - Number(power), 0), MOST_DIGITS);
}

/** Numbers as text in the language and the format of a chart. */
export interface NumberTexts {
  /** The complete value. Text keeps its exact digits. */
  full(value: unknown): string;
  /** A short value, such as `12K`. */
  short(value: number): string;
  /** Short values that differ from each other, for the labels of an axis. */
  labels(values: readonly number[]): string[];
}

/** Write numbers for a chart. */
export function numberTexts(locale: string, format: Intl.NumberFormatOptions): NumberTexts {
  const full = numberFormat(locale, format);
  const { minimumFractionDigits = 0, maximumFractionDigits = 0 } = full.resolvedOptions();
  const fixed = format.maximumFractionDigits !== undefined ||
    format.maximumSignificantDigits !== undefined;
  const compact = (digits: number) =>
    numberFormat(locale, {
      notation: 'compact',
      ...format,
      minimumFractionDigits: 0,
      maximumFractionDigits: digits,
    });
  // Three decimal places would show 0.0004 as zero.
  const tiny = numberFormat(locale, { ...format, maximumSignificantDigits: 3 });
  const isTiny = (value: number) => !fixed && value !== 0 && Math.abs(value) < 0.001;
  return {
    full(value): string {
      const number = readNumber(value);
      if (number === null) return DASH;
      if (typeof value !== 'string') return (isTiny(number) ? tiny : full).format(number);
      const text = value.trim();
      const digits = digitsOf(text);
      const exact = fixed || digits <= minimumFractionDigits ? full : numberFormat(locale, {
        ...format,
        minimumFractionDigits: digits,
        maximumFractionDigits: Math.max(digits, maximumFractionDigits),
      });
      return exact.format(text as `${number}`);
    },
    short: (value) => (isTiny(value) ? tiny : compact(Math.abs(value) < 1 ? 3 : 1)).format(value),
    labels(values): string[] {
      for (let digits = 1;; digits++) {
        const texts = values.map((value) => compact(digits).format(value));
        // 0.02 and 0.04 would both be "0" with one digit.
        if (digits > 12 || new Set(texts).size === texts.length) return texts;
      }
    },
  };
}

/** The change between two values as a percentage, or nothing when it has none. */
export function changeText(
  before: number | null,
  now: number | null,
  locale: string,
): string | undefined {
  if (before === null || now === null || !before) return undefined;
  const change = (now - before) / Math.abs(before);
  return numberFormat(locale, {
    style: 'percent',
    signDisplay: 'exceptZero',
    maximumFractionDigits: Math.abs(change) < 0.1 ? 1 : 0,
  }).format(change).replace('-', '−');
}

/** Moments as text in the language and the time zone of a chart. */
export interface TimeTexts {
  /** The name of a row. Beside a moment of the same day, the time is enough. */
  row(moment: number, beside?: number): string;
  /** The label of a tick. */
  tick(tick: TimeTick): string;
}

/** Write moments for a chart whose rows have a distance of `step` and cover `span`. */
export function timeTexts(
  locale: string,
  timeZone: string,
  step: number,
  span: number,
): TimeTexts {
  const formats = new Map<string, Intl.DateTimeFormat>();
  const write = (moment: number, options: Intl.DateTimeFormatOptions) => {
    const name = JSON.stringify(options);
    const format = formats.get(name) ?? new Intl.DateTimeFormat(locale, { timeZone, ...options });
    formats.set(name, format);
    return format.format(moment);
  };
  const clock = (moment: number, length: number) =>
    write(moment, {
      hour: '2-digit',
      minute: '2-digit',
      second: length < MINUTE ? '2-digit' : undefined,
      hourCycle: 'h23',
    });
  const year = (moment: number) => write(moment, { year: 'numeric' });
  const day = (moment: number) => {
    if (step > 360 * DAY) return year(moment);
    if (step > 27 * DAY) return write(moment, { month: 'short', year: 'numeric' });
    return write(moment, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: span > 360 * DAY ? 'numeric' : undefined,
    });
  };
  const days = countsDays(step);
  return {
    row(moment, beside): string {
      const date = day(moment);
      if (days) return date;
      const time = clock(moment, step);
      return beside !== undefined && date === day(beside) ? time : `${date}, ${time}`;
    },
    tick({ moment, unit, step: size, newYear }): string {
      if (unit === 'time') return clock(moment, size);
      if (newYear) return year(moment);
      return write(moment, { month: 'short', day: unit === 'day' ? 'numeric' : undefined });
    },
  };
}

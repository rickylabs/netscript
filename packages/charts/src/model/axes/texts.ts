import { countsDays, type TimeTick } from './time-ticks.ts';

const MINUTE = 60_000;
const DAY = 86_400_000;

/** Stands for a missing value. A missing value is never zero. */
export const DASH = '–';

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
  const full = new Intl.NumberFormat(locale, format);
  const { minimumFractionDigits = 0, maximumFractionDigits = 0 } = full.resolvedOptions();
  const fixed = format.maximumFractionDigits !== undefined ||
    format.maximumSignificantDigits !== undefined;
  const compact = (digits: number) =>
    new Intl.NumberFormat(locale, {
      notation: 'compact',
      ...format,
      minimumFractionDigits: 0,
      maximumFractionDigits: digits,
    });
  const short = compact(1);
  const small = compact(3);
  return {
    full(value): string {
      if (typeof value === 'number') return Number.isFinite(value) ? full.format(value) : DASH;
      if (typeof value !== 'string' || !value.trim() || Number.isNaN(Number(value))) return DASH;
      const digits = /^[^.eE]*\.(\d+)$/.exec(value)?.[1].length ?? 0;
      const exact = fixed || digits <= minimumFractionDigits
        ? full
        : new Intl.NumberFormat(locale, {
          ...format,
          minimumFractionDigits: digits,
          maximumFractionDigits: Math.max(digits, maximumFractionDigits),
        });
      return exact.format(value as `${number}`);
    },
    short: (value) => (Math.abs(value) < 1 ? small : short).format(value),
    labels(values): string[] {
      for (let digits = 1;; digits++) {
        const texts = values.map((value) => compact(digits).format(value));
        // 0.02 and 0.04 would both be "0" with one digit.
        if (digits > 8 || new Set(texts).size === texts.length) return texts;
      }
    },
  };
}

/** The change between two values as a percentage, or nothing when it has none. */
export function changeText(
  before: number | null,
  now: number | null,
  locale: string | undefined,
): string | undefined {
  if (before === null || now === null || !before) return undefined;
  const change = (now - before) / Math.abs(before);
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    signDisplay: 'exceptZero',
    maximumFractionDigits: Math.abs(change) < 0.1 ? 1 : 0,
  }).format(change).replace('-', '−');
}

/** Moments as text in the language and the time zone of a chart. */
export interface TimeTexts {
  /** The name of a row. */
  row(moment: number): string;
  /** The name of a row beside another one. The day is left out when both have the same. */
  beside(moment: number, other: number): string;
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
  const write = (moment: number, name: string, options: Intl.DateTimeFormatOptions) => {
    let format = formats.get(name);
    if (!format) {
      format = new Intl.DateTimeFormat(locale, { timeZone, ...options });
      formats.set(name, format);
    }
    return format.format(moment);
  };
  const clock = (moment: number, seconds: boolean) =>
    write(moment, seconds ? 'seconds' : 'minutes', {
      hour: '2-digit',
      minute: '2-digit',
      second: seconds ? '2-digit' : undefined,
      hourCycle: 'h23',
    });
  const year = (moment: number) => write(moment, 'year', { year: 'numeric' });
  const day = (moment: number) => {
    if (step > 360 * DAY) return year(moment);
    if (step > 27 * DAY) return write(moment, 'row', { month: 'short', year: 'numeric' });
    return write(moment, 'row', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: span > 360 * DAY ? 'numeric' : undefined,
    });
  };
  const row = (moment: number) =>
    countsDays(step) ? day(moment) : `${day(moment)}, ${clock(moment, step < MINUTE)}`;
  return {
    row,
    beside: (moment, other) =>
      !countsDays(step) && day(moment) === day(other) ? clock(moment, step < MINUTE) : row(moment),
    tick({ moment, unit, step: size, newYear }): string {
      if (unit === 'time') return clock(moment, size < MINUTE);
      if (unit === 'day') return write(moment, 'day', { day: 'numeric', month: 'short' });
      return newYear ? year(moment) : write(moment, 'month', { month: 'short' });
    },
  };
}

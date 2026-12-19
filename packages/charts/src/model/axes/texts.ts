import { readNumber } from '../../domain/rows.ts';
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
      if (readNumber(value) === null) return DASH;
      const decimals = typeof value === 'string' && /^[^.eE]*\.(\d+)$/.exec(value);
      const digits = decimals ? decimals[1].length : 0;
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

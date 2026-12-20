import { dateFormat } from './formats.ts';
import { countsDays, type TimeTick } from './time-ticks.ts';

const MINUTE = 60_000;
const DAY = 86_400_000;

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
  const write = (moment: number, options: Intl.DateTimeFormatOptions) =>
    dateFormat(locale, { timeZone, ...options }).format(moment);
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

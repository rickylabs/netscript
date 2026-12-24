import { dateFormat } from './axes/formats.ts';

const DAY = 86_400_000;
/** 53 weeks. A longer list of days has no room for a number in each of them. */
export const MOST_DAYS = 371;

/** The places whose week starts on another day than Monday, from the data of Unicode CLDR. */
const SUNDAY = 'AG AS BD BR BS BT BW BZ CA CO DM DO ET GT GU HK HN ID IL IN JM JP KE KH KR LA MH ' +
  'MM MO MT MX MZ NI NP PA PE PH PK PR PT PY SA SG SV TH TT TW UM US VE VI WS YE ZA ZW';
const SATURDAY = 'AF BH DJ DZ EG IQ IR JO KW LY OM QA SD SY';

/**
 * The day on which a week starts, with 0 for Sunday. `Intl` does not tell it in every browser, and
 * the page of the server would then differ from the one of the browser.
 */
export function firstWeekday(locale: string): number {
  const region = new Intl.Locale(locale).maximize().region ?? '001';
  return region === 'MV' ? 5 : SATURDAY.includes(region) ? 6 : SUNDAY.includes(region) ? 0 : 1;
}

/** One day of a calendar. */
export interface CalendarDay {
  /** The start of the day in UTC, whatever time zone the calendar has. */
  readonly day: number;
  /** The row of the data, or nothing for a day without one. */
  readonly row?: number;
}

/** Days without a gap between the first and the last one, and what does not fit into them. */
export interface Calendar {
  readonly days: readonly CalendarDay[];
  /** Rows whose day is not a date. */
  readonly invalid: number;
  /** Rows that a later one of the same day replaces. */
  readonly replaced: number;
  /** Days before the ones that show. */
  readonly earlier: number;
}

/** The calendar day of a moment in a time zone, as the start of this day in UTC. */
export function dayOf(moment: unknown, timeZone: string): number {
  if (!(moment instanceof Date) || Number.isNaN(moment.getTime())) return NaN;
  const parts: Record<string, string> = {};
  const format = dateFormat('en-US', {
    timeZone,
    era: 'short',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  });
  for (const { type, value } of format.formatToParts(moment)) parts[type] = value;
  const rawYear = Number(parts.year);
  const year = parts.era === 'BC' ? 1 - rawYear : rawYear;
  const utc = new Date(0);
  utc.setUTCFullYear(year, Number(parts.month) - 1, Number(parts.day));
  return utc.getTime();
}

/** Put moments on the days of a time zone. They can have any order. */
export function calendarOf(moments: readonly unknown[], timeZone: string): Calendar {
  const rows = new Map<number, number>();
  let invalid = 0;
  for (const [row, moment] of moments.entries()) {
    const day = dayOf(moment, timeZone);
    if (Number.isNaN(day)) invalid++;
    else rows.set(day, row);
  }
  let [first, last] = [Infinity, -Infinity];
  for (const day of rows.keys()) [first, last] = [Math.min(first, day), Math.max(last, day)];
  const count = rows.size ? Math.round((last - first) / DAY) + 1 : 0;
  const shown = Math.min(count, MOST_DAYS);
  return {
    days: Array.from({ length: shown }, (_, i) => {
      const day = last - (shown - 1 - i) * DAY;
      return { day, row: rows.get(day) };
    }),
    invalid,
    replaced: moments.length - invalid - rows.size,
    earlier: count - shown,
  };
}

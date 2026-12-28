import { dayOf } from './days.ts';
import { between, rangeOf } from './figure-rows.ts';

const DAY = 86_400_000;

/** A row between two days. */
export interface PlacedSpan {
  /** The first and the last day, each as the start of the day in UTC. */
  readonly start: number;
  readonly end: number;
  /** The places of both on the scale, from 0 to 1. */
  readonly from: number;
  readonly to: number;
  /** Whether the last day lies before today. */
  readonly late: boolean;
}

/** The rows of a chart of spans on one scale, and what does not fit into it. */
export interface SpanPlaces {
  /** One entry for each row. A row without two days in order has none. */
  readonly spans: readonly (PlacedSpan | undefined)[];
  /** The days with a label, one step apart. Today is one of them. */
  readonly ticks: readonly { readonly day: number; readonly at: number }[];
  /** Today, and its place on the scale. */
  readonly today?: { readonly day: number; readonly at: number };
  /** The days that the scale covers. */
  readonly days: number;
  /** Rows without a valid date. */
  readonly invalid: number;
  /** Rows whose end lies before their start. */
  readonly reversed: number;
}

/**
 * Put rows between two days on one scale.
 *
 * @param now The moment that says what is late. Without a valid one, nothing is.
 * @param from The scale starts here at the earliest.
 * @param room The part of the scale that a label needs, for a scale with this many days.
 */
export function spanPlaces(
  starts: readonly unknown[],
  ends: readonly unknown[],
  { now, from, timeZone, room }: {
    readonly now?: Date;
    readonly from?: Date;
    readonly timeZone: string;
    readonly room: (days: number) => number;
  },
): SpanPlaces {
  const today = dayOf(now, timeZone);
  const rows = starts.map((start, i) => [dayOf(start, timeZone), dayOf(ends[i], timeZone)]);
  const known = rows.filter(([start, end]) => start <= end);
  const invalid = rows.filter((days) => days.some(Number.isNaN)).length;
  const [lowest, highest] = rangeOf([...known.flat(), today]);
  const first = dayOf(from, timeZone);
  const low = first > lowest && first < highest ? first : lowest;
  // One day alone still has a length.
  const high = Math.max(highest, low + DAY);
  const at = (day: number) => between(day, low, high);

  const days = (high - low) / DAY;
  const least = Math.max(1, days * room(days));
  // One day, two days, or whole weeks.
  const step = DAY * (least > 2 ? Math.ceil(least / 7) * 7 : Math.ceil(least));
  const ticks: { day: number; at: number }[] = [];
  // The labels count from today, so it never stands between two of them.
  const before = Number.isNaN(today) ? 0 : ((today - low) % step + step) % step;
  for (let day = low + before; known.length && day <= high; day += step) {
    ticks.push({ day, at: at(day) });
  }
  return {
    spans: rows.map(([start, end]) =>
      start <= end ? { start, end, from: at(start), to: at(end), late: end < today } : undefined
    ),
    ticks,
    today: today >= low ? { day: today, at: at(today) } : undefined,
    days,
    invalid,
    reversed: rows.length - known.length - invalid,
  };
}

import { round } from './path.ts';

/** The place of every row at every moment, counted from 0. A gap has none. */
export type Places = readonly (readonly (number | null)[])[];

/**
 * Rank the rows at each moment. The last moments stand under each other, so a shorter history
 * starts later. Of two equal values, the earlier row of the data is first.
 */
export function placesOf(histories: readonly (readonly (number | null)[])[]): Places {
  const moments = Math.max(0, ...histories.map(({ length }) => length));
  const at = (row: number, moment: number) =>
    histories[row][moment - moments + histories[row].length] ?? null;
  const places: (number | null)[][] = histories.map(() => []);
  for (let moment = 0; moment < moments; moment++) {
    const order = histories.map((_, row) => row).filter((row) => at(row, moment) !== null)
      .sort((a, b) => Number(at(b, moment)) - Number(at(a, moment)));
    places.forEach((row) => row.push(null));
    order.forEach((row, place) => places[row][moment] = place);
  }
  return places;
}

/** The rows as they stand at the last moment. Rows without a value then come last. */
export function lastOrder(places: Places): number[] {
  const last = (row: number) => places[row].at(-1) ?? places.length;
  return places.map((_, row) => row).sort((a, b) => last(a) - last(b));
}

/**
 * A line through the places of one row, in a box of 1000 by 1000. It is level at every moment, so
 * two lines only cross between two moments. A gap stops it.
 */
export function placePath(row: readonly (number | null)[], rows: number): string {
  const x = (moment: number) => row.length > 1 ? moment / (row.length - 1) * 1000 : 500;
  const y = (place: number) => round((place + 0.5) / rows * 1000, 1);
  return row.map((place, moment) => {
    if (place === null) return '';
    const before = row[moment - 1];
    if (before == null) return `M${round(x(moment), 1)} ${y(place)}`;
    const middle = round((x(moment - 1) + x(moment)) / 2, 1);
    return `C${middle} ${y(before)} ${middle} ${y(place)} ${round(x(moment), 1)} ${y(place)}`;
  }).join('');
}

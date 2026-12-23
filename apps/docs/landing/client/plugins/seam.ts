/** The app and a plugin: two round forms with one seam. */
import { rounded } from '../shapes.ts';

export interface SeamOptions {
  readonly width: number;
  readonly height: number;
  /** Height of a row. */
  readonly row: number;
  /** Where the plugin starts in each row. Nothing for a row that it does not reach. */
  readonly edges: readonly (number | undefined)[];
  /** The name stands on the right side of the rows. On a phone it stands below them. */
  readonly nameWidth: number;
  readonly narrow: boolean;
}

type Corner = [x: number, y: number, r: number];

const WIDE = { gap: 6, corner: 20, outer: 30 } as const;
const NARROW = { gap: 4, corner: 13, outer: 18 } as const;

/**
 * The plugin has a back on the right and an arm for each part. The app has the same distance to it
 * everywhere. Returns the two forms as paths.
 */
export function seam(
  { width, height, row, edges, nameWidth, narrow }: SeamOptions,
): { app: string; plugin: string } {
  const { gap, corner, outer } = narrow ? NARROW : WIDE;
  // On a phone the plugin begins at its first part, and the app is above it from edge to edge.
  const first = narrow ? Math.max(0, edges.findIndex((edge) => edge !== undefined)) : 0;
  const top = first * row;
  const starts = edges.map((edge, index) =>
    index < first ? width + gap : edge ?? width - nameWidth
  );
  if (narrow) starts.push(0);
  const last = starts.length - 1;

  // A corner that points out has the radius `corner`, and the one around it has the gap as well.
  const radius = (from: number, to: number) => to > from ? corner : corner + gap;
  const shift = (from: number | undefined, to: number | undefined) =>
    from === undefined || to === undefined || from === to ? 0 : to > from ? gap : -gap;

  const plugin: Corner[] = [];
  const app: Corner[] = [[0, 0, outer]];
  for (const [index, start] of starts.entries()) {
    const above = starts[index - 1] ?? width;
    const below = starts[index + 1] ?? width;
    const isName = narrow && index === last;
    const from = index * row;
    const to = index === last ? height : from + row;
    if (index < first) {
      const middle: Corner = [(width + starts[first]) / 2, top, 0];
      plugin.push(middle, middle);
    } else {
      plugin.push(
        [start, from, radius(start, above)],
        [start, to, isName ? outer : radius(start, below)],
      );
    }
    const end = Math.max(0, start - gap);
    app.push([
      end,
      from + shift(starts[index - 1], start),
      index > 0 ? radius(above, start) : first > 0 ? outer : radius(above, start) - gap,
    ], [
      end,
      isName ? from - gap : to + shift(start, starts[index + 1]),
      isName ? outer : radius(below, start) - (index === last ? gap : 0),
    ]);
  }
  plugin.push([width, height, outer], [width, top, first > 0 ? corner : outer]);
  if (!narrow) app.push([0, height, outer]);
  return { app: rounded(app, corner), plugin: rounded(plugin, corner) };
}

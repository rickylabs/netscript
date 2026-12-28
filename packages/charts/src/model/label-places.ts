/** A label along the edge of a drawing. */
export interface PlacedLabel {
  readonly text: string;
  /** From 0 to 1. */
  readonly at: number;
  /** Only a wide chart has room for it. */
  readonly minor: boolean;
  /** The label that stands out. */
  readonly strong?: boolean;
}

/** The width of a letter with 12 px, and the space between two labels. */
const LETTER = 7.2;
const SPACE = 8;
/** The width of a narrow chart and of the first wide one. */
const NARROW = 245;
const WIDE = 440;

/** The width that a label needs, in pixels. */
const widthOf = (text: string) => text.length * LETTER + SPACE;

/** The part of a scale with this many pixels that the longest of some labels needs. */
export const roomOf = (texts: readonly string[], width: number): number =>
  Math.max(...texts.map(widthOf)) / width;

/**
 * Choose every nth name, so that no label touches the next one in a chart of any width.
 *
 * @param places The place of each name from 0 to 1. An empty name has no label.
 * @param every How many names one label stands for, when the app knows a good number.
 * @param beside The room that something beside the edge takes from the chart, in pixels.
 */
export function namePlaces(
  names: readonly string[],
  places: readonly number[],
  every = 1,
  beside = 0,
): PlacedLabel[] {
  const count = names.length;
  const widest = names.reduce((most, name) => Math.max(most, widthOf(name)), 0);
  const step = (room: number, base: number) =>
    base * Math.max(1, Math.ceil(count * widest / room / base));
  const wide = step(WIDE - beside, Math.max(1, Math.floor(every) || 1));
  const narrow = step(NARROW - beside, wide);
  return names.flatMap((text, i) =>
    // A last label without its whole step could touch the one before, or the edge.
    text && i % wide === 0 && (!i || i + wide <= count)
      ? [{ text, at: places[i], minor: i % narrow > 0 || i > 0 && i + narrow > count }]
      : []
  );
}

/** Leave out each label of an axis that would touch the one before it in a narrow chart. */
export function levelPlaces(texts: readonly string[], places: readonly number[]): PlacedLabel[] {
  const labels: PlacedLabel[] = [];
  for (const [i, text] of texts.entries()) {
    const last = labels.at(-1);
    const room = last && (widthOf(last.text) + widthOf(text)) / 2 / NARROW;
    if (room === undefined || Math.abs(places[i] - last!.at) >= room) {
      labels.push({ text, at: places[i], minor: false });
    }
  }
  return labels;
}

/**
 * Move labels along an edge until none is closer to the next one than `gap`. They keep their order
 * and stay between 0 and 1.
 */
export function spreadOut(places: readonly number[], gap: number): number[] {
  const order = places.map((_, i) => i).sort((a, b) => places[a] - places[b]);
  const moved = [...places];
  order.forEach((i, n) => {
    if (n) moved[i] = Math.max(moved[i], moved[order[n - 1]] + gap);
  });
  let top = 1;
  for (const i of order.reverse()) {
    moved[i] = Math.min(moved[i], top);
    top = moved[i] - gap;
  }
  return moved;
}

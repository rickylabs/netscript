/** A label of an axis. */
export interface Tick {
  /** Stays the same for a value when the axis changes. */
  readonly key: string;
  /** The position in axis units. */
  readonly at: number;
  readonly text: string;
  /** The width of the chart in pixels below which this label gives way. */
  readonly room?: number;
}

/** The widths at which the stylesheet hides labels. */
const STEP = 80;
/** A label that needs a wider chart than this is left out. */
const WIDEST = 1200;
const CHARACTER = 7.6;
const SPACE = 20;
/** The value axis and the padding of the chart. */
const BESIDE = 40;
/** More labels than this do not fit into the widest chart. */
const MOST = 12;
const LONGEST = 14;

/** Labels with level 0 stay longest. Half of the labels leave at a time, so the others stay. */
export function levelOf(index: number): number {
  return index % 8 === 0 ? 0 : index % 4 === 0 ? 1 : index % 2 === 0 ? 2 : 3;
}

/** The next width at which the stylesheet hides labels, or nothing when no chart is as wide. */
function widthStep(need: number): number | undefined {
  // Phones are 320 to 340 pixels wide inside their padding, so this range has one more step.
  if (need > 320 && need <= 340) return 340;
  return need > WIDEST ? undefined : Math.ceil(need / STEP) * STEP;
}

/** A label before it has a width. Level 0 stays longest when the room runs out. */
type Wish = Tick & { readonly level: number };

/**
 * Give each label the width that it needs. The server does not know the width of the chart, so the
 * stylesheet hides the labels that have no room.
 *
 * @param wide A factor for labels that move and need more room.
 */
export function withRoom(ticks: readonly Wish[], wide: number = 1): Tick[] {
  const longest = ticks.reduce((length, tick) => Math.max(length, tick.text.length), 0);
  const all = ticks.length * (longest * CHARACTER * wide + SPACE) + BESIDE;
  return ticks.flatMap((tick) => {
    if (!tick.level) return [tick];
    const room = widthStep(all / 2 ** (3 - tick.level));
    return room ? [{ ...tick, room }] : [];
  });
}

/**
 * The width of the chart in pixels from which a text of some length fits into every place, or
 * nothing when no chart is wide enough.
 */
export function roomFor(places: number, characters: number): number | undefined {
  return widthStep(places * (characters * CHARACTER + 4) + BESIDE);
}

/** The labels of an axis with names. Long names are shortened, and the table has all of them. */
export function nameTicks(names: readonly string[], at: (index: number) => number): Tick[] {
  const every = Math.ceil(names.length / MOST);
  return withRoom(names.flatMap((key, index) => {
    if (index % every) return [];
    const letters = [...key];
    const text = letters.length > LONGEST ? letters.slice(0, LONGEST - 1).join('') + '…' : key;
    return [{ key, at: at(index), text, level: levelOf(index / every) }];
  }));
}

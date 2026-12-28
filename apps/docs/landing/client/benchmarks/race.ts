/** One second of requests: each dot is a group of requests, in columns of three. */
import { fixed } from './drawing.ts';

const ROWS = 3;
/** The part of a column that the dot fills. */
const FILL = .8;

export interface Grid {
  /** Requests for one dot. */
  readonly requests: number;
  /** Distance between two dots. */
  readonly pitch: number;
  readonly height: number;
}

/** The dots of the fastest stack fill the width. */
export function gridFor(fastest: number, width: number, small: boolean): Grid {
  const requests = small ? 100 : 40;
  const pitch = width / Math.ceil(fastest / requests / ROWS);
  return { requests, pitch, height: fixed(pitch * (ROWS - 1 + FILL)) };
}

export function dots(rate: number, { requests, pitch }: Grid): string {
  const size = pitch * FILL;
  const [r, d] = [(size / 2).toFixed(2), size.toFixed(2)];
  return Array.from({ length: Math.round(rate / requests) }, (_, index) => {
    const x = Math.floor(index / ROWS) * pitch;
    const y = index % ROWS * pitch + size / 2;
    return `M${x.toFixed(2)} ${y.toFixed(2)}a${r} ${r} 0 1 0 ${d} 0a${r} ${r} 0 1 0 -${d} 0`;
  }).join('');
}

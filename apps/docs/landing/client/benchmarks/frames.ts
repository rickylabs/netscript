/** How long a page takes to show its frame: a drop runs along a strand until the frame is there. */
import { strand } from '../shapes.ts';
import { type Chart, path, sideOf } from './drawing.ts';

export const frames: Chart = ({ frames: rows }, { width, small }, { rival, time = Infinity }) => {
  const r = small ? 9 : 13;
  const half = small ? 2.5 : 3;
  const foot = r * 2.4;
  const size = small ? 22 : 32;
  const step = small ? 68 : 88;
  const first = small ? 38 : 44;
  const slowest = Math.max(...rows.map(({ ms }) => ms));
  const room = width - (small ? 100 : 142);
  const name = (row: typeof rows[number]) => row.runtime ? `${row.name}, ${row.runtime}` : row.name;
  return {
    height: first + step * (rows.length - 1) + r + 2,
    label: `Time until the page shows its frame. ${
      rows.map((row) => `${name(row)}: ${row.ms.toFixed(1)} ms`).join(', ')
    }.`,
    body: rows.map((row, index) => {
      const side = sideOf(row.name, rival);
      const y = first + index * step;
      const now = Math.min(row.ms, time);
      const x = Math.max(room * now / slowest, r * 3);
      const line = strand(
        [{ x: x - r, r }, { x: x - r, tail: x * .3, r: r * .4 }],
        half,
        x - half,
        y,
        half,
        { foot, whole: true },
      );
      const strong = side === 'other' ? '' : ' strong';
      return `<text x="0" y="${y - (small ? 18 : 24)}" class="name${strong}">${name(row)}</text>` +
        path(side === 'other' ? 'fill-base' : `fill-${side}`, line) +
        `<text x="${(x + r).toFixed(1)}" y="${y + size * .35}" class="value" ` +
        `style="font-size:${size}px">${now.toFixed(1)} ms</text>`;
    }).join(''),
  };
};

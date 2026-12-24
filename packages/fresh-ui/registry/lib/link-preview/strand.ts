/**
 * The strand of a link preview: it grows out of the line under a word, finds its way between the
 * words of the other lines, and carries the preview under the paragraph.
 */
export type Point = readonly [x: number, y: number];

/** One line of text with the middle of every space in it. */
export interface TextLine {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly gaps: readonly number[];
}

/** How many points a strand has. It is always the same, so one strand can turn into another. */
export const POINTS = 81;

/** The lines of a paragraph and their spaces, in the coordinates of the page. */
export function linesOf(paragraph: Element): TextLine[] {
  const rows: { top: number; bottom: number; left: number; right: number; gaps: number[] }[] = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? '';
    for (const { 0: word, index } of text.matchAll(/\S+|\s+/g)) {
      range.setStart(node, index);
      range.setEnd(node, index + word.length);
      for (const box of range.getClientRects()) {
        if (box.width < .5) continue;
        const middle = (box.top + box.bottom) / 2 + scrollY;
        let row = rows.find(({ top, bottom }) => middle > top && middle < bottom);
        if (!row) {
          row = { top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity, gaps: [] };
          rows.push(row);
        }
        row.top = Math.min(row.top, box.top + scrollY);
        row.bottom = Math.max(row.bottom, box.bottom + scrollY);
        if (/\s/.test(word)) {
          row.gaps.push(box.left + box.width / 2 + scrollX);
        } else {
          row.left = Math.min(row.left, box.left + scrollX);
          row.right = Math.max(row.right, box.right + scrollX);
        }
      }
    }
  }
  return rows.filter(({ right }) => right > 0).sort((a, b) => a.top - b.top);
}

/** Room between the strand and the first or the last letter of a line. */
const BESIDE = 9;

/** The free places of a line: its spaces, and beside the line every place where the strand is already. */
function placesOf(
  { gaps, left, right }: TextLine,
  from: readonly number[],
  low: number,
  high: number,
): number[] {
  const places = gaps.filter((x) => x > left && x < right);
  if (right + BESIDE < high) {
    places.push(right + BESIDE, ...from.filter((x) => x > right + BESIDE && x < high));
  }
  if (left - BESIDE > low) {
    places.push(left - BESIDE, ...from.filter((x) => x < left - BESIDE && x > low));
  }
  return places;
}

/**
 * The way from a word to the end of its paragraph, one free place in each line. It bends as little
 * as it can. `from` and `to` are the ends of the word.
 */
export function wayBetween(
  lines: readonly TextLine[],
  from: number,
  to: number,
  low: number,
  high: number,
): number[] {
  const middle = (from + to) / 2;
  let ways = [{ x: middle, cost: 0, path: [] as number[] }];
  for (const [index, line] of lines.entries()) {
    const next = placesOf(line, ways.map(({ x }) => x), low, high).map((x) => {
      const best = ways.map((way) => {
        const bend = Math.abs(way.x - x);
        const start = index === 0 ? Math.max(0, from + 8 - x, x - to + 8) * 6 + bend * .2 : bend;
        return { x, cost: way.cost + start + bend * bend * .02, path: [...way.path, x] };
      }).sort((a, b) => a.cost - b.cost)[0];
      return best;
    });
    if (next.length > 0) ways = next;
  }
  return ways.sort((a, b) => a.cost - b.cost)[0].path;
}

/** The middle of the strand: level with a line of text it goes straight, and it bends between two. */
export function strandAlong(
  start: Point,
  lines: readonly TextLine[],
  way: readonly number[],
  end: number,
): Point[] {
  const stops: Point[] = [start];
  way.forEach((x, index) => {
    const { top, bottom } = lines[index];
    const height = bottom - top;
    // The strand is straight beside the small letters. Above and below them it has room to bend.
    stops.push([x, top + height * .36], [x, bottom - height * .3]);
  });
  const last = stops.at(-1)!;
  stops.push([last[0], Math.max(end, last[1] + 1)]);

  const dense: Point[] = [];
  for (let i = 1; i < stops.length; i++) {
    const [[ax, ay], [bx, by]] = [stops[i - 1], stops[i]];
    const pull = (by - ay) * .5;
    for (let k = i === 1 ? 0 : 1; k <= 12; k++) {
      const t = k / 12;
      const u = 1 - t;
      dense.push([
        ax * (u * u * u + 3 * u * u * t) + bx * (3 * u * t * t + t * t * t),
        u * u * u * ay + 3 * u * u * t * (ay + pull) + 3 * u * t * t * (by - pull) + t * t * t * by,
      ]);
    }
  }
  return evenly(dense, POINTS);
}

/** The same line with points at equal distances. */
function evenly(points: readonly Point[], count: number): Point[] {
  const at = [0];
  for (let i = 1; i < points.length; i++) {
    at.push(
      at[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]),
    );
  }
  const length = at.at(-1)! || 1;
  const out: Point[] = [];
  let i = 1;
  for (let k = 0; k < count; k++) {
    const goal = length * k / (count - 1);
    while (i < at.length - 1 && at[i] < goal) i++;
    const t = Math.min(1, Math.max(0, (goal - at[i - 1]) / (at[i] - at[i - 1] || 1)));
    out.push([
      points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t,
      points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t,
    ]);
  }
  return out;
}

const n = (value: number) => value.toFixed(2);

/** A smooth line through points that stand close together. */
export function lineThrough(points: readonly Point[]): string {
  const [first, ...rest] = points;
  let path = `M${n(first[0])} ${n(first[1])}`;
  rest.forEach(([x, y], index) => {
    const next = rest[index + 1];
    path += next
      ? `Q${n(x)} ${n(y)} ${n((x + next[0]) / 2)} ${n((y + next[1]) / 2)}`
      : `L${n(x)} ${n(y)}`;
  });
  return path;
}

/** How long the root of the strand is, and how wide it starts on each side. */
const ROOT = { deep: 17, wide: 19 };

/** The line under the word, from `a` to `b`. */
export function lineUnder(a: number, b: number, y: number, half: number): string {
  return `M${n(a)} ${n(y - half)}L${n(b)} ${n(y - half)}A${half} ${half} 0 0 1 ${n(b)} ${
    n(y + half)
  }` +
    `L${n(a)} ${n(y + half)}A${half} ${half} 0 0 1 ${n(a)} ${n(y - half)}Z`;
}

/**
 * The root of the strand. It starts wide on the line under the word, gets thin on the way of the
 * strand and turns with it. At the end of a word it has only one side.
 */
export function rootOf(
  points: readonly Point[],
  a: number,
  b: number,
  half: number,
  grown: number,
): string {
  const [x, y] = points[0];
  const deep = ROOT.deep * grown;
  if (deep < 1) return '';
  const wide = [Math.min(ROOT.wide, x - a), Math.min(ROOT.wide, b - x)]
    .map((side) => Math.max(half, side * grown));
  const over: string[] = [];
  const under: string[] = [];
  for (let i = 0; i <= 14; i++) {
    const at = i / 14;
    const [px] = along(points, at * deep);
    const thin = (1 - at) ** 3.2;
    const py = y + at * deep;
    over.push(`${n(px + half + (wide[1] - half) * thin)} ${n(py)}`);
    under.unshift(`${n(px - half - (wide[0] - half) * thin)} ${n(py)}`);
  }
  return `M${over.join('L')}L${under.join('L')}Z`;
}

/** The point of the strand at this height below its start. */
function along(points: readonly Point[], down: number): Point {
  const goal = points[0][1] + down;
  const next = points.findIndex(([, y]) => y >= goal);
  const at = next < 0 ? points.length - 1 : Math.max(1, next);
  const [[ax, ay], [bx, by]] = [points[at - 1], points[at]];
  const t = by > ay ? Math.min(1, (goal - ay) / (by - ay)) : 0;
  return [ax + (bx - ax) * t, goal];
}

export interface Hanging {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly height: number;
  /** Where the strand comes in. */
  readonly x: number;
  readonly radius: number;
  /** Half of the strand. */
  readonly strand: number;
  /** How far the lower edge hangs down while the body moves. */
  readonly sag: number;
}

/** The body that hangs on the strand. Small it is a drop, large it is a sheet with soft corners. */
export function hangingBody({ left, right, top, height, x, radius, strand, sag }: Hanging): string {
  const width = right - left;
  const bottom = top + height;
  // A small body is a round drop. In a large one a corner starts early and turns slowly.
  const drop = 23 * Math.min(1, Math.max(0, 1 - (height - 46) / 60));
  const widest = Math.max(radius * 1.45, drop);
  const e = Math.min(widest, width / 2, height / 2);
  const pull = .45 - .15 * (widest && e / widest);
  const c = e * pull;
  const neck = Math.min(16, 4 + height * .22);
  // The strand opens into the upper edge. Near a corner both share the room that is there.
  const sideOf = (room: number) => {
    const corner = Math.min(e, room * .6);
    return [Math.max(strand, Math.min(44, room - corner)), corner];
  };
  const [toLeft, eLeft] = sideOf(x - left);
  const [toRight, eRight] = sideOf(right - x);
  const inner = (width - 2 * e) * .3;
  return [
    `M${n(x - strand)} ${n(top - neck)}`,
    `L${n(x + strand)} ${n(top - neck)}`,
    `C${n(x + strand)} ${n(top - neck * .3)} ${n(x + toRight * .36)} ${n(top)} ${n(x + toRight)} ${
      n(top)
    }`,
    `L${n(right - eRight)} ${n(top)}`,
    `C${n(right - eRight * pull)} ${n(top)} ${n(right)} ${n(top + c)} ${n(right)} ${n(top + e)}`,
    `L${n(right)} ${n(bottom - e)}`,
    `C${n(right)} ${n(bottom - c)} ${n(right - c)} ${n(bottom + sag * .3)} ${n(right - e)} ${
      n(bottom + sag * .5)
    }`,
    `C${n(right - e - inner)} ${n(bottom + sag)} ${n(left + e + inner)} ${n(bottom + sag)} ${
      n(left + e)
    } ${n(bottom + sag * .5)}`,
    `C${n(left + c)} ${n(bottom + sag * .3)} ${n(left)} ${n(bottom - c)} ${n(left)} ${
      n(bottom - e)
    }`,
    `L${n(left)} ${n(top + e)}`,
    `C${n(left)} ${n(top + c)} ${n(left + eLeft * pull)} ${n(top)} ${n(left + eLeft)} ${n(top)}`,
    `L${n(x - toLeft)} ${n(top)}`,
    `C${n(x - toLeft * .36)} ${n(top)} ${n(x - strand)} ${n(top - neck * .3)} ${n(x - strand)} ${
      n(top - neck)
    }Z`,
  ].join('');
}

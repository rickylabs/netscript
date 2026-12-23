/**
 * Branches from a line of code to what it does. A line has one stem. It gets thinner with every
 * branch that leaves it, and each branch ends in a drop.
 */
import { calm, clamp, easeOut, svg } from '../motion.ts';
import { outline, type Point, swell } from '../shapes.ts';

/** Start, the place of the stem, and the end. */
type Way = readonly [x: number, y: number, stem: number, toY: number, toX: number];

interface Branch {
  readonly name: string;
  readonly way: Way;
  /** The heights at which this stem lets a branch go, on the same side of the line. */
  readonly heights: readonly number[];
  /** The number of branches of the line. */
  readonly count: number;
}

interface Stem {
  readonly x: number;
  readonly y: number;
  readonly to: { readonly name: string; readonly x: number; readonly y: number }[];
  /** Its place from the left. */
  column: number;
}

/** Space between a branch and what it touches. */
const GAP = 8;
const TURN = 20;
const MOVE_MS = 420;

export interface Branches {
  /** Draw the branches of the current code. */
  draw(now?: boolean): void;
  light(names: readonly string[]): void;
  readonly svg: SVGSVGElement;
}

/** `lineOf` finds the line of code that gives a result, in the code that is shown. */
export function branches(
  figure: HTMLElement,
  lineOf: (name: string) => HTMLElement | undefined,
): Branches {
  const host = svg('svg', figure, { class: 'branches', 'aria-hidden': 'true' });
  const paths = new Map<string, SVGPathElement>();
  const shown = new Map<string, Way>();
  let frame = 0;

  /** Measure where each branch starts and ends. */
  function measure(): Branch[] {
    const box = figure.getBoundingClientRect();
    const stems = new Map<HTMLElement, Stem>();
    for (const result of figure.querySelectorAll<HTMLElement>('[data-to]')) {
      const name = result.dataset.to!;
      const line = lineOf(name);
      const text = line && [...line.querySelector('.tx')!.getClientRects()].at(-1);
      if (!line || !text || !result.offsetParent) continue;
      const end = result.getBoundingClientRect();
      let stem = stems.get(line);
      if (!stem) {
        const code = line.closest('.code')!.getBoundingClientRect();
        const x = Math.min(text.right, code.right) - box.left + 12;
        stem = { x, y: text.top + text.height / 2 - box.top, to: [], column: 0 };
        stems.set(line, stem);
      }
      stem.to.push({ name, x: end.left - box.left - GAP, y: end.top + end.height / 2 - box.top });
    }
    return arrange([...stems.values()].sort((a, b) => a.y - b.y));
  }

  function set(branch: Branch, way: Way): void {
    shown.set(branch.name, way);
    paths.get(branch.name)!.setAttribute('d', branchPath(way, branch.heights, branch.count));
  }

  return {
    svg: host,
    draw(now = false) {
      cancelAnimationFrame(frame);
      const next = measure();
      const before = new Map(shown);
      for (const [name, path] of paths) {
        if (next.some((branch) => branch.name === name)) continue;
        path.remove();
        paths.delete(name);
        shown.delete(name);
      }
      for (const { name } of next) {
        if (paths.has(name)) continue;
        const path = svg('path', host);
        path.style.setProperty('--n', `${paths.size}`);
        path.dataset.name = name;
        paths.set(name, path);
      }
      if (now || calm.matches) {
        for (const branch of next) set(branch, branch.way);
        return;
      }
      const started = performance.now();
      const step = (time: number) => {
        const share = easeOut(Math.min(1, (time - started) / MOVE_MS));
        for (const branch of next) {
          const [, , , y, x] = branch.way;
          const from = before.get(branch.name) ?? [x - 50, y, x - 30, y, x];
          const at = (index: number) => from[index] + (branch.way[index] - from[index]) * share;
          set(branch, [at(0), at(1), at(2), at(3), at(4)]);
        }
        if (share < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    },
    light(names) {
      for (const [name, path] of paths) {
        const isLit = names.includes(name);
        path.toggleAttribute('data-lit', isLit);
        // It lies over the others.
        if (isLit) host.append(path);
      }
    },
  };
}

/**
 * Every line of code has its own stem. A stem that runs past a lower line stands to the right of
 * the stem of that line, so nothing crosses.
 */
function arrange(stems: readonly Stem[]): Branch[] {
  if (stems.length === 0) return [];
  const heights = ({ to }: Stem) => to.map(({ y }) => y);
  for (let pass = 0; pass < stems.length; pass++) {
    for (const [index, stem] of stems.entries()) {
      for (const lower of stems.slice(index + 1)) {
        if (Math.max(...heights(stem)) > lower.y - 12) {
          stem.column = Math.max(stem.column, lower.column + 1);
        } else if (Math.min(...heights(lower)) < stem.y + 12) {
          lower.column = Math.max(lower.column, stem.column + 1);
        }
      }
    }
  }
  const end = Math.min(...stems.flatMap(({ to }) => to.map(({ x }) => x))) - 26;
  const last = Math.max(...stems.map(({ column }) => column));
  const step = Math.min(
    17,
    ...stems.filter(({ column }) => column < last)
      .map(({ x, column }) => Math.max(5, (end - x - 28) / (last - column))),
  );
  return stems.flatMap((stem) =>
    stem.to.map(({ name, x, y }) => ({
      name,
      way: [stem.x, stem.y, end - (last - stem.column) * step, y, x],
      heights: heights(stem).filter((other) => y > stem.y ? other > stem.y : other <= stem.y),
      count: stem.to.length,
    }))
  );
}

/** Half of the thickness of a stem that carries `count` branches. */
const thickness = (count: number) => .7 + .62 * Math.sqrt(count);

/** The outline of one branch. */
function branchPath([x, y, stem, toY, toX]: Way, heights: readonly number[], count: number) {
  const first = Math.max(4, Math.min(TURN, stem - x - 12));
  const down = Math.sign(toY - y) || 1;
  const second = Math.min(TURN, Math.abs(toY - y) / 2);
  const points: Point[] = [[x, y]];
  const straight = (px: number, py: number, by = 5) => {
    const [fromX, fromY] = points.at(-1)!;
    const steps = Math.max(1, Math.ceil(Math.hypot(px - fromX, py - fromY) / by));
    for (let i = 1; i <= steps; i++) {
      points.push([fromX + (px - fromX) * i / steps, fromY + (py - fromY) * i / steps]);
    }
  };
  const turn = (a: Point, b: Point, c: Point) => {
    for (let i = 1; i <= 12; i++) {
      const t = i / 12;
      const u = 1 - t;
      points.push([
        u * u * a[0] + 2 * u * t * b[0] + t * t * c[0],
        u * u * a[1] + 2 * u * t * b[1] + t * t * c[1],
      ]);
    }
  };
  const corner = Math.max(x + 1.6, stem - first);
  // More points where the outline is round.
  for (const more of [.05, .2, .45, .8]) points.push([x + more, y]);
  straight(Math.max(x + 1.6, Math.min(x + 26, stem - first)), y, .8);
  straight(corner, y);
  turn([stem - first, y], [stem, y], [stem, y + down * second]);
  straight(stem, toY - down * second);
  turn([stem, toY - down * second], [stem, toY], [stem + TURN, toY]);
  straight(toX - .8, toY, .8);
  for (const left of [.45, .2, .05, 0]) points.push([toX - left, toY]);

  const lengths: number[] = [];
  let length = 0;
  for (const [i, [px, py]] of points.entries()) {
    if (i > 0) length += Math.hypot(px - points[i - 1][0], py - points[i - 1][1]);
    lengths.push(length);
  }
  const turned = stem - first - x;
  const over: Point[] = [];
  const under: Point[] = [];
  for (const [i, [px, py]] of points.entries()) {
    const at = lengths[i];
    // The stem has the thickness of the branches that are still ahead.
    const ahead = heights.reduce(
      (sum, height) =>
        sum + (Math.abs(height - toY) < 1 ? 0 : clamp(((height - py) * down + 12) / 24)),
      1,
    );
    const share = clamp((at - turned) / 30);
    const half = thickness(count) +
      (thickness(Math.min(count, ahead)) - thickness(count)) * (at <= turned ? 0 : share);
    const wide = Math.max(
      half,
      at < 24 ? swell(at - 5, 5, half, 9) : 0,
      length - at < 20 ? swell(length - at - 4, 4, half, 8) : 0,
    );
    const before = points[Math.max(0, i - 1)];
    const after = points[Math.min(points.length - 1, i + 1)];
    const distance = Math.hypot(after[0] - before[0], after[1] - before[1]) || 1;
    const [nx, ny] = [(before[1] - after[1]) / distance, (after[0] - before[0]) / distance];
    over.push([px + nx * wide, py + ny * wide]);
    under.push([px - nx * wide, py - ny * wide]);
  }
  return outline([...over, ...under.reverse()]);
}

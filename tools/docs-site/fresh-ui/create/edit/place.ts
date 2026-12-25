/** Where the window of the choices stands, and the arm that connects it with its part. */

/** The window of the browser. A bar at the top of the app covers what scrolls below it. */
export interface View {
  readonly width: number;
  readonly height: number;
  readonly head: number;
  /** The window stands at the lower edge, as wide as the app. */
  readonly isNarrow: boolean;
  /** The part keeps its place while the app scrolls. */
  readonly isFixed: boolean;
}

/** A part with some room around it, in the window of the browser. */
export interface Target {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export type Side = 'dock' | 'below' | 'above' | 'left' | 'right' | 'inside';

/** Between a part and its window. */
const GAP = 24;
const FREE = GAP + 6;
const EDGE = 14;
/** So much of a part that is taller than the app says which one it is. */
const PIECE = 60;

export const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));

/** The height that a part and its window share. */
const roomIn = ({ height, head }: View): number => height - head - 10;
/** The part and its window do not fit above each other. */
export const isTall = (part: Target, win: Size, view: View): boolean =>
  part.height + GAP + win.height > roomIn(view);
export const fitsBeside = (part: Target, win: Size, view: View): boolean =>
  Math.max(view.width - part.left - part.width, part.left) >= win.width + FREE;

export function sideFor(part: Target, win: Size, view: View): Side {
  if (view.isNarrow) return 'dock';
  const hasRight = view.width - part.left - part.width >= win.width + FREE;
  const hasLeft = part.left >= win.width + FREE;
  if (isTall(part, win, view)) {
    if (hasRight) return 'right';
    if (hasLeft) return 'left';
  }
  if (view.height - part.top - part.height >= win.height + FREE) return 'below';
  if (part.top >= win.height + FREE) return 'above';
  if (hasRight) return 'right';
  if (hasLeft) return 'left';
  return part.height < view.height * .95 ? 'below' : 'inside';
}

export interface Placed {
  readonly x: number;
  readonly y: number;
  /** The outline of the arm. It is empty when the window lies on its part. */
  readonly arm: string;
}

export function placeAt(side: Side, part: Target, win: Size, view: View): Placed {
  const { left, top, width, height } = part;
  const flat = (length: number): number => length - part.radius * 1.6;
  if (side === 'left' || side === 'right') {
    // A tall window in a low app stands over the bar at the top.
    const lowest = view.height - win.height - 10;
    const y = clamp(top + height / 2 - win.height / 2, Math.min(view.head, lowest), lowest);
    const at = clamp(top + Math.min(height / 2, 120), y + 34, y + win.height - 34);
    if (side === 'right') {
      const x = left + width + GAP;
      return { x, y, arm: arm(true, at, left + width - 1, x + 1, flat(height)) };
    }
    const x = left - GAP - win.width;
    return { x, y, arm: arm(true, at, left + 1, x + win.width - 1, flat(height)) };
  }
  const x = side === 'dock'
    ? 0
    : clamp(left + width / 2 - win.width / 2, EDGE, view.width - win.width - EDGE);
  const at = clamp(
    left + width / 2,
    Math.max(x + 34, left + EDGE),
    Math.min(x + win.width - 34, left + width - EDGE),
  );
  const down = (y: number): string => arm(false, at, top + height - 1, y + 1, flat(width));
  if (side === 'below') {
    const free = top + height + GAP;
    // Scrolling does not help a fixed part, so its window comes closer, or stands over it.
    const y = view.isFixed ? Math.min(free, view.height - win.height - 10) : free;
    return { x, y, arm: y - top - height > 6 ? down(y) : '' };
  }
  if (side === 'above') {
    const y = top - GAP - win.height;
    return { x, y, arm: arm(false, at, top + 1, y + win.height - 1, flat(width)) };
  }
  if (side === 'inside') return { x, y: Math.max(10, view.height - win.height - 18), arm: '' };
  const y = view.height - win.height;
  const between = y - top - height;
  return { x, y, arm: between > 6 && between < 40 && at > 0 ? down(y) : '' };
}

/** How far the app scrolls when the window opens, so that the part and the window are both in sight. */
export function scrollFor(side: Side, part: Target, win: Size, view: View, y: number): number {
  const { top, height } = part;
  const end = view.height - 10;
  const above = top - view.head;
  const over = y + win.height - view.height + 12;
  const isCut = top < view.head || top + height > end;
  if (view.isFixed) return 0;
  switch (side) {
    case 'left':
    case 'right':
      if (!isCut) return 0;
      if (height > roomIn(view)) {
        return top + height < view.head + PIECE || top > end - PIECE ? above : 0;
      }
      return above < 0 ? above : Math.min(above, top + height - view.height + 16);
    case 'below':
      if (y + win.height <= end && top >= view.head) return 0;
      return isTall(part, win, view) ? over : Math.min(above, Math.max(over, above));
    case 'above':
      if (top + height <= end) return 0;
      return Math.max(0, Math.min(top + height - view.height + EDGE, y - view.head));
    case 'dock': {
      // The part comes to rest right above the window.
      const by = height < y - 90 ? top + height - y + 12 : top - 76;
      return Math.abs(by) > 8 ? by : 0;
    }
  }
  return 0;
}

/** Its feet are hollow, and never wider than the straight side of the part. */
function arm(across: boolean, at: number, from: number, to: number, straight: number): string {
  const direction = Math.sign(to - from) || 1;
  const half = Math.min(6, straight / 4 + 1);
  const end = Math.min(12, Math.abs(to - from) / 2);
  const start = clamp(straight / 2 - half, 0, end);
  const point = (along: number, beside: number): string =>
    across ? `${along} ${beside}` : `${beside} ${along}`;
  const [low, high] = [at - half, at + half];
  const [foot, neck] = [from + direction * start, to - direction * end];
  return `M${point(from, low - start)}Q${point(from, low)} ${point(foot, low)}` +
    `L${point(neck, low)}Q${point(to, low)} ${point(to, low - end)}` +
    `L${point(to, high + end)}Q${point(to, high)} ${point(neck, high)}` +
    `L${point(foot, high)}Q${point(from, high)} ${point(from, high + start)}Z`;
}

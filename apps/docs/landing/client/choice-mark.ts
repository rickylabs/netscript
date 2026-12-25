/**
 * The mark of a choice: a drop that flows to the next one. Its front leaves first, the middle gets
 * thin and the rest follows. In another line of text it does not cross the words: it runs out at
 * the old place and grows at the new one.
 */
import { calm, clamp } from './motion.ts';
import { footOf, swell } from './shapes.ts';

/** Where the mark rests: a line from one point to another. A line without length is a dot. */
export type Rest = readonly [fromX: number, fromY: number, toX: number, toY: number];

/** The place of a choice inside its group. */
export interface Place {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ChoiceMarkOptions {
  /** Height of the mark. With 0 it is as high as the choice. */
  readonly height?: number;
  /** Radius of the front on its way. */
  readonly bead?: number;
  /** How thin the middle can get, as a share of its height. */
  readonly thin?: number;
  /** Finds the current choice, as a selector or a function. */
  readonly current?: string | (() => Element | null);
  readonly spot: (place: Place, choice: Element) => Rest;
  /** It goes from row to row as one body. */
  readonly down?: boolean;
  /** It follows a text that somebody types. */
  readonly live?: boolean;
}

export interface ChoiceMark {
  readonly svg: SVGSVGElement;
  /** Go to the current choice, or stand there at once when `quiet` is set. */
  place(quiet?: boolean): void;
}

/** One of the points along a drop. Each has its own speed. */
interface Joint {
  x: number;
  y: number;
  speedX: number;
  speedY: number;
}

interface Drop {
  to: Rest;
  readonly joints: Joint[];
  size: number;
  grow: 0 | 1;
  /** The end of the line that leads. */
  lead: 'first' | 'last';
}

const JOINTS = 16;
const LAST = JOINTS - 1;
const PRESSED = '[aria-pressed=true],[aria-selected=true]';
const WATCHED = ['aria-pressed', 'aria-selected', 'aria-current', 'data-idle'];
const SVG = 'http://www.w3.org/2000/svg';

export function choiceMark(
  host: HTMLElement,
  { height: fixed = 3, bead = 4.5, thin = .42, current = PRESSED, spot, down, live }:
    ChoiceMarkOptions,
): ChoiceMark {
  const svg = document.createElementNS(SVG, 'svg');
  const body = document.createElementNS(SVG, 'path');
  const ends = document.createElementNS(SVG, 'path');
  svg.setAttribute('class', 'choice-mark');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(body, ends);

  let height = fixed;
  let now: Drop | undefined;
  let old: Drop | undefined;
  let marked: Element | null = null;
  let key = '';
  let frame = 0;
  let last = 0;

  /** The body of a drop and its two round ends. */
  function outline({ to, joints, size, lead }: Drop): [body: string, ends: string] {
    if (size < .04) return ['', ''];
    const half = height / 2 * size;
    const atRest = Math.hypot(to[2] - to[0], to[3] - to[1]) / LAST;
    const extra = height / JOINTS;
    const pieces = joints.slice(1).map(({ x, y }, i) =>
      Math.hypot(x - joints[i].x, y - joints[i].y)
    );
    const length = pieces.reduce((sum, piece) => sum + piece, 0);
    if (length < .6) return ['', disc(joints[0].x, joints[0].y, half)];

    const forward = lead === 'last';
    const head = joints[forward ? LAST : 0];
    const run = Math.min(1, Math.hypot(head.speedX, head.speedY) / 600) * Math.min(1, length / 24);
    const slim = height < 20 ? Math.max(0, Math.min(1, length / (LAST * atRest + height) - 1)) : 0;
    // The drop keeps its mass: where it is long it is thin, and its end is thinner than its front.
    const widths = joints.map((_, i) => {
      const around = (pieces[Math.max(0, i - 1)] + pieces[Math.min(JOINTS - 2, i)]) / 2;
      const toFront = (forward ? i : LAST - i) / LAST;
      const mass = Math.sqrt((atRest + extra) / (around + extra));
      return half * clamp(mass, thin, 1.25) * (1 - slim * .45 * (1 - toFront));
    });
    const r = Math.max(widths[forward ? LAST : 0], half + (bead * size - half) * run);
    const foot = Math.max(8, r * 6);
    const near = Math.min(length, footOf(r, half * thin * .5, foot) + 2);

    const points: [x: number, y: number, wide: number][] = [];
    const joint = (i: number) => joints[clamp(i, 0, LAST)];
    let passed = 0;
    pieces.forEach((piece, i) => {
      const [a, b, c, d] = [joint(i - 1), joint(i), joint(i + 1), joint(i + 2)];
      const steps = clamp(Math.ceil(piece / 3), 1, 10);
      for (let k = 0; k < steps + Number(i === JOINTS - 2); k++) {
        const t = k / steps;
        const at = passed + piece * t;
        const fromHead = forward ? length - at : at;
        let wide = widths[i] + (widths[i + 1] - widths[i]) * t;
        if (fromHead < near && r > wide) wide = Math.max(wide, swell(fromHead, r, wide, foot));
        points.push([between(a.x, b.x, c.x, d.x, t), between(a.y, b.y, c.y, d.y, t), wide]);
      }
      passed += piece;
    });

    const left: string[] = [];
    const right: string[] = [];
    points.forEach(([x, y, wide], i) => {
      const [fromX, fromY] = points[Math.max(0, i - 1)];
      const [toX, toY] = points[Math.min(points.length - 1, i + 1)];
      const long = Math.hypot(toX - fromX, toY - fromY) || 1;
      const [dx, dy] = [(toX - fromX) / long * wide, (toY - fromY) / long * wide];
      left.push(`${(x - dy).toFixed(2)} ${(y + dx).toFixed(2)}`);
      right.unshift(`${(x + dy).toFixed(2)} ${(y - dx).toFixed(2)}`);
    });
    return [`M${[...left, ...right].join('L')}Z`, disc(...points[0]) + disc(...points.at(-1)!)];
  }

  function draw(): void {
    const drops = [old, now].map((drop) => drop ? outline(drop) : ['', '']);
    body.setAttribute('d', drops[0][0] + drops[1][0]);
    ends.setAttribute('d', drops[0][1] + drops[1][1]);
  }

  function stand(): void {
    cancelAnimationFrame(frame);
    frame = 0;
    old = undefined;
    if (now) now = standing(now.to);
    draw();
  }

  /** Move a drop by some time. The result says whether it still has a way to go. */
  function move(drop: Drop, seconds: number): boolean {
    const goal = line(drop.to);
    for (let left = seconds; left > 0; left -= .008) {
      const dt = Math.min(left, .008);
      drop.size += (drop.grow - drop.size) * Math.min(1, dt * (drop.grow ? 16 : 11));
      drop.joints.forEach((joint, i) => {
        // On its way down the middle leads and the ends follow, as in a falling drop.
        const lead = down
          ? Math.sin(Math.PI * i / LAST)
          : (drop.lead === 'last' ? i : LAST - i) / LAST;
        const pull = down ? 18 + 3.5 * lead : 11.5 + 10.5 * lead ** 1.3;
        const brake = 2 * pull * (1 - .2 * lead);
        joint.speedX += ((goal[i][0] - joint.x) * pull * pull - joint.speedX * brake) * dt;
        joint.speedY += ((goal[i][1] - joint.y) * pull * pull - joint.speedY * brake) * dt;
        joint.x += joint.speedX * dt;
        joint.y += joint.speedY * dt;
      });
    }
    return Math.abs(drop.grow - drop.size) > .02 ||
      drop.joints.some((joint, i) =>
        Math.hypot(goal[i][0] - joint.x, goal[i][1] - joint.y) > .15 ||
        Math.hypot(joint.speedX, joint.speedY) > 3
      );
  }

  function step(time: number): void {
    const seconds = Math.min(.034, (time - last) / 1000);
    last = time;
    if (old && !move(old, seconds)) old = undefined;
    const busy = now !== undefined && move(now, seconds);
    if (busy || old) {
      draw();
      frame = requestAnimationFrame(step);
    } else if (now) stand();
    else {
      frame = 0;
      draw();
    }
  }

  function run(): void {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }

  function place(quiet = false): void {
    if (svg.parentNode !== host) host.append(svg);
    const choice = typeof current === 'string' ? host.querySelector(current) : current();
    const box = host.getBoundingClientRect();
    if (!box.width) {
      now = undefined;
      marked = choice;
      return;
    }
    if (!choice) {
      marked = null;
      key = '';
      if (now && !quiet && !calm.matches) {
        old = runOut(now);
        now = undefined;
        return run();
      }
      now = undefined;
      return stand();
    }

    const own = choice.getBoundingClientRect();
    height = fixed || own.height;
    const next = spot({
      // The mark scrolls with the choices.
      x: own.left - box.left - host.clientLeft + host.scrollLeft,
      y: own.top - box.top - host.clientTop + host.scrollTop,
      width: own.width,
      height: own.height,
    }, choice);
    const nextKey = next.map((value) => value.toFixed(1)).join();
    if (nextKey === key && now) return;
    key = nextKey;
    const same = choice === marked;
    marked = choice;
    if (calm.matches || (quiet && !(live && now) && (same || !now))) {
      now = standing(next);
      return stand();
    }

    const [x, y, endX, endY] = next;
    const dot = x === endX && y === endY;
    const grown = (): Drop => ({ ...standing(next, [x, y, x, y]), size: dot ? 0 : .5 });
    if (!now) now = grown();
    else if (!down && (dot ? Math.abs(x - now.to[0]) > 2 : Math.abs(y - now.to[1]) > 6)) {
      old = runOut(now);
      now = grown();
    } else {
      const middle = (now.joints[0].x + now.joints[LAST].x) / 2;
      now.to = next;
      now.lead = dot || (x + endX) / 2 >= middle ? 'last' : 'first';
    }
    run();
  }

  new MutationObserver((changes) => {
    const own = (node: Node) => node === svg;
    const real = changes.some((change) =>
      change.type === 'attributes'
        ? !own(change.target)
        : [...change.addedNodes, ...change.removedNodes].some((node) => !own(node))
    );
    if (real) place(changes.every((change) => change.type !== 'attributes'));
  }).observe(host, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: WATCHED,
  });
  const fit = () => {
    key = '';
    place(true);
  };
  new ResizeObserver(fit).observe(host);
  document.fonts.ready.then(fit);
  fit();
  return { place, svg };
}

/** The mark lies under the words of a choice. `up` is its distance from the lower edge. */
export function underWords(height: number, up: number): ChoiceMarkOptions['spot'] {
  return (place, choice) => {
    const style = getComputedStyle(choice);
    const y = place.y + place.height - up - height / 2;
    return [
      place.x + parseFloat(style.paddingLeft) + height / 2,
      y,
      place.x + place.width - parseFloat(style.paddingRight) - height / 2,
      y,
    ];
  };
}

/** The mark is a dot in front of a choice. */
export function dotBefore(height: number): ChoiceMarkOptions['spot'] {
  return ({ x, y, height: high }) => [x + height / 2, y + high / 2, x + height / 2, y + high / 2];
}

/** The mark is a pill behind a choice. */
export function behindChoice({ x, y, width, height }: Place): Rest {
  return [x + height / 2, y + height / 2, x + width - height / 2, y + height / 2];
}

function line([fromX, fromY, toX, toY]: Rest): (readonly [x: number, y: number])[] {
  return Array.from(
    { length: JOINTS },
    (_, i) => [fromX + (toX - fromX) * i / LAST, fromY + (toY - fromY) * i / LAST],
  );
}

function standing(to: Rest, from: Rest = to): Drop {
  const joints = line(from).map(([x, y]) => ({ x, y, speedX: 0, speedY: 0 }));
  return { to, joints, size: 1, grow: 1, lead: 'last' };
}

/** A drop that shrinks into the end of its line. */
function runOut(drop: Drop): Drop {
  const [, , x, y] = drop.to;
  return Object.assign(drop, { grow: 0, lead: 'last', to: [x, y, x, y] });
}

function disc(x: number, y: number, r: number): string {
  const [radius, width] = [r.toFixed(2), (r * 2).toFixed(2)];
  return `M${(x - r).toFixed(2)} ${y.toFixed(2)}a${radius} ${radius} 0 1 1 ${width} 0` +
    `a${radius} ${radius} 0 1 1 -${width} 0Z`;
}

/** A place on the smooth curve through four values, between the second and the third one. */
function between(a: number, b: number, c: number, d: number, t: number): number {
  return .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t +
    (3 * b - a - 3 * c + d) * t * t * t);
}

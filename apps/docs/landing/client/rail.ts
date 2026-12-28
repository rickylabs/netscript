/**
 * A row of bodies on a strand, and a drop that runs through it. A body fills from the side where
 * the drop comes in.
 */
import { clamp, dropBetween, glide, smooth } from './motion.ts';
import { type Body, bridge, disc, footOf, strand } from './shapes.ts';

/** A body of the rail, with its place along it. */
export interface Station {
  readonly at: number;
  readonly r: number;
  readonly phi?: number;
}

export interface RailShape {
  /** The rail goes down instead of to the right. */
  readonly tall: boolean;
  /** Half of the thickness of the strand. */
  readonly half: number;
  /** Radius of the drop. */
  readonly drop: number;
}

export interface RailOptions {
  /** Radius of the spot of colour in the drop. */
  readonly core?: number;
  readonly speed?: number;
  /** Hears for each body whether it is full. */
  readonly tell?: (index: number, full: boolean) => void;
}

export interface Rail {
  set(stations: readonly Station[], cross: number, shape: RailShape): void;
  to(index: number, now?: boolean): void;
}

/** The three layers are the way ahead, the way behind the drop, and the drop with full bodies. */
export function rail(
  [ahead, behind, running]: readonly SVGElement[],
  { core = 0, speed = 9, tell = () => {} }: RailOptions = {},
): Rail {
  running.innerHTML = '<g><g></g><path/><circle class="core" r="0"/></g>';
  const group = running.firstElementChild!;
  const [full, drop, spot] = group.children;
  let stations: readonly Station[] = [];
  let shape: RailShape = { tall: false, half: 4, drop: 13 };
  let middle = 0;

  const run = glide((front, end, pace) => {
    const { tall, half, drop: r } = shape;
    const far = Math.max(front, end);
    const wide = footOf(r, half, r * 1.9) + 2;
    const last = stations.at(-1)!.at;
    const near = stations.reduce((best, station) =>
      Math.abs(station.at - front) < Math.abs(best.at - front) ? station : best
    );
    const inside = smooth(Math.max(0, 1 - Math.abs(near.at - front) / (near.r + 12)));
    stations.forEach((station, index) => {
      const share = station.at <= far + .3
        ? 1
        : smooth(Math.max(0, 1 - (station.at - far) / (station.r + 14)));
      const circle = full.children[index];
      circle.setAttribute('r', (station.r * share).toFixed(2));
      circle.setAttribute('cx', (station.at - (1 - share) * station.r).toFixed(2));
      tell(index, share > .6);
    });

    const from = Math.max(stations[0].at, Math.min(front, end) - wide);
    const to = Math.min(
      last,
      Math.max(end, front + wide + (near.at + near.r - 4 - front - wide) * inside),
    );
    const still = front === end || to <= from;
    drop.setAttribute('d', still ? '' : strand(dropBetween(front, end, r), from, to, middle, half));
    const rest = `calc(100% - ${Math.min(last + 9, far + 4).toFixed(1)}px)`;
    behind.style.clipPath = tall
      ? `inset(-20px -20px ${rest} -20px)`
      : `inset(-20px ${rest} -20px -20px)`;
    if (core) {
      spot.setAttribute('cx', (front - clamp(pace * .008, -5, 5)).toFixed(1));
      spot.setAttribute('r', `${core * (r / 13)}`);
    }
  }, speed);

  return {
    set(next, cross, nextShape) {
      stations = next;
      middle = cross;
      shape = nextShape;
      const bodies = next.map(({ at, r, phi }): Body =>
        shape.tall ? { x: cross, y: at, r, phi } : { x: at, y: cross, r, phi }
      );
      const arms = `<path d="${
        bodies.slice(1).map((body, index) => bridge(bodies[index], body, shape.half)).join('')
      }"/>`;
      ahead.innerHTML = arms + bodies.map((body) => disc(body)).join('');
      behind.innerHTML = arms;
      full.innerHTML = next.map(() => `<circle cy="${cross}"/>`).join('');
      spot.setAttribute('cy', `${cross}`);
      // The drop is drawn for a level rail, so a tall one changes the axes.
      if (shape.tall) group.setAttribute('transform', 'matrix(0 1 1 0 0 0)');
      else group.removeAttribute('transform');
    },
    to: (index, now) => run.to(stations[Math.min(index, stations.length - 1)].at, now),
  };
}

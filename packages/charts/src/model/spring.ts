/**
 * One critically damped spring for a whole chart. A position is a sum of two curves that every mark
 * shares: `a` for the distance and `b` for the speed. A chart therefore needs two numbers for each
 * frame, and not two for each mark.
 */
const STIFFNESS = 13;

/** After this time in seconds, the rest of the way is less than a pixel. */
export const SETTLED = 0.9;

/** The place of something that moves. */
export interface Track {
  /** The end of the movement. */
  to: number;
  /** The distance to the end at the start of the movement. */
  distance: number;
  /** The speed at the start of the movement, for each second. */
  speed: number;
}

/** A track that does not move. */
export const still = (to: number): Track => ({ to, distance: 0, speed: 0 });

/** The two curves at a time in seconds, and how fast they change. */
export interface Curves {
  readonly a: number;
  readonly b: number;
  readonly aSpeed: number;
  readonly bSpeed: number;
}

/** The curves before a movement starts, when every track is at its end. */
export const REST: Curves = { a: 0, b: 0, aSpeed: 0, bSpeed: 0 };

/** The curves at a time in seconds after the start. */
export function curvesAt(time: number): Curves {
  const fade = Math.exp(-STIFFNESS * time);
  return {
    a: (1 + STIFFNESS * time) * fade,
    b: time * fade,
    aSpeed: -STIFFNESS * STIFFNESS * time * fade,
    bSpeed: (1 - STIFFNESS * time) * fade,
  };
}

/** The present place of a track. */
export function placeOf(track: Track, { a, b }: Pick<Curves, 'a' | 'b'>): number {
  return track.to + track.distance * a + track.speed * b;
}

/** Send a track to a new end. It starts from its present place with its present speed. */
export function redirect(track: Track, to: number, curves: Curves): void {
  const place = placeOf(track, curves);
  const speed = track.distance * curves.aSpeed + track.speed * curves.bSpeed;
  track.to = to;
  track.distance = place - to;
  track.speed = speed;
}

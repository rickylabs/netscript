/** The example data of the browser pages. Every page gets the same numbers. */

/** One day of invitations at Acme. */
export interface Day {
  readonly day: Date;
  readonly invitations: number;
  readonly monthBefore: number;
  readonly members: number;
  readonly guests: number;
  readonly declined: number;
  readonly week: number;
}

/** A wave with a little noise, always the same for the same row. */
function wave(row: number, height: number, length: number): number {
  const noise = Math.abs(Math.sin(row * 12.9898) * 43758.5453) % 1;
  return Math.round(height * (0.62 + 0.28 * Math.sin(row / length) + 0.2 * noise));
}

/** How many invitations go out from Sunday to Saturday, as a part of the busiest day. */
const WEEK = [0.34, 0.88, 1, 0.95, 0.9, 0.78, 0.41];

/** The invitations of a day: a weekly pattern, a slow rise and a little noise. */
function sent(row: number, height: number): number {
  const noise = Math.abs(Math.sin((row + 3) * 12.9898) * 43758.5453) % 1;
  return Math.round(height * WEEK[(row + 5) % 7] * (0.76 + row / 310 + 0.26 * noise));
}

/** Days from 1 May 2026, in UTC. */
export function days(count: number): Day[] {
  return Array.from({ length: count }, (_, row) => {
    const invitations = sent(row, 50);
    const members = Math.round(invitations * 0.7);
    return {
      day: new Date(Date.UTC(2026, 4, 1 + row)),
      invitations,
      monthBefore: sent(row + 42, 41),
      members,
      guests: invitations - members,
      declined: wave(row + 9, 9, 3),
      week: 18 + Math.floor((row + 4) / 7),
    };
  });
}

/** The hours until 400 invitations were answered. */
export const hours: readonly number[] = Array.from({ length: 400 }, (_, row) => {
  const part = Math.abs(Math.sin((row + 1) * 78.233) * 43758.5453) % 1;
  return -13 * Math.log(1 - part * 0.995);
});

/** Teams with names of different lengths. */
export const teams: readonly { readonly team: string; readonly seats: number }[] = [
  { team: 'Support', seats: 42 },
  { team: 'Product design', seats: 31 },
  { team: 'Finance and administration', seats: 18 },
  { team: 'Sales', seats: 27 },
  { team: 'Operations', seats: 12 },
];

/** One value every 2 seconds up to a moment, for a chart that moves with the clock. */
export function recent(
  until: number,
  count: number,
): { at: Date; requests: number; duration: number }[] {
  const last = Math.floor(until / 2000);
  return Array.from({ length: count }, (_, i) => {
    const step = last - count + 1 + i;
    return {
      at: new Date(step * 2000),
      requests: wave(step, 80, 7),
      duration: wave(step, 240, 11),
    };
  });
}

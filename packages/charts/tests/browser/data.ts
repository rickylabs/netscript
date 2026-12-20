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

/** The hours until 360 invitations were answered. */
export const hours: readonly number[] = Array.from({ length: 360 }, (_, row) => {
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

/** A part of a whole, or a step on a way. */
export interface Part {
  readonly name: string;
  readonly count: number | null;
}

/** Where the members of Acme come from. */
export const sources: readonly Part[] = [
  { name: 'Invitation', count: 148 },
  { name: 'Company directory', count: 96 },
  { name: 'Single sign-on', count: 61 },
  { name: 'Import', count: 27 },
  { name: 'Other', count: 9 },
];

/** The way from an invitation to a member. */
export const steps: readonly Part[] = [
  { name: 'Invited', count: 480 },
  { name: 'Opened', count: 352 },
  { name: 'Signed in', count: 241 },
  { name: 'Finished profile', count: 198 },
  { name: 'Active', count: 164 },
];

/** A team with its members now, a year before and in each month. */
export interface Team {
  readonly team: string;
  readonly members: number | null;
  readonly yearBefore: number | null;
  readonly months: readonly (number | null)[];
}

export const teamsOverTime: readonly Team[] = [
  { team: 'Support', members: 42, yearBefore: 28, months: [28, 30, 31, 36, 39, 42] },
  { team: 'Product design', members: 37, yearBefore: 35, months: [35, 34, 36, 35, 36, 37] },
  { team: 'Sales', members: 31, yearBefore: 38, months: [38, 37, 33, 32, 33, 31] },
  {
    team: 'Finance and administration',
    members: 18,
    yearBefore: 16,
    months: [16, 16, 17, 20, 19, 18],
  },
  { team: 'Operations', members: 12, yearBefore: 19, months: [19, 18, 18, 15, 14, 12] },
];

/** A benchmark with two measures. */
export interface Benchmark {
  readonly name: string;
  readonly milliseconds: number;
  readonly megabytes: number;
  readonly ours: boolean;
}

export const benchmarks: readonly Benchmark[] = [
  { name: 'Empty page', milliseconds: 4, megabytes: 18, ours: true },
  { name: 'List', milliseconds: 12, megabytes: 31, ours: true },
  { name: 'Table', milliseconds: 38, megabytes: 64, ours: true },
  { name: 'Search', milliseconds: 41, megabytes: 70, ours: false },
  { name: 'Report', milliseconds: 160, megabytes: 120, ours: false },
  { name: 'Import', milliseconds: 260, megabytes: 310, ours: true },
  { name: 'Export', milliseconds: 235, megabytes: 290, ours: false },
  { name: 'Full text index', milliseconds: 480, megabytes: 430, ours: false },
  { name: 'Image', milliseconds: 75, megabytes: 240, ours: false },
  { name: 'Login', milliseconds: 22, megabytes: 20, ours: false },
];

/** A cloud of benchmarks, always the same. The first three are ours. */
export function many(count: number): Benchmark[] {
  // Browsers disagree about the last digits of a sine and a power.
  const rounded = (value: number) => Math.round(value * 1000) / 1000;
  return Array.from({ length: count }, (_, row) => {
    const noise = (seed: number) => Math.abs(Math.sin((row + 1) * seed) * 43758.5453) % 1;
    const milliseconds = rounded(10 ** (0.5 + 1.9 * noise(12.9898)));
    return {
      name: `Case ${row + 1}`,
      milliseconds,
      megabytes: rounded(4 * milliseconds ** 0.8 * (0.5 + noise(78.233))),
      ours: row < 3,
    };
  });
}

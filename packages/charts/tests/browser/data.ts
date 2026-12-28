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

// Browsers disagree about the last digits of a sine.
const noise = (row: number, seed: number) =>
  Math.round((Math.abs(Math.sin((row + 1) * seed) * 43758.5453) % 1) * 1e6) / 1e6;

/** The sign-ins of one hour of a week. */
export interface Hour {
  readonly day: string;
  readonly hour: string;
  readonly signIns: number | null;
}

/** A week with its busiest hour on Tuesday morning. */
export const week: readonly Hour[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  .flatMap((day, row) =>
    Array.from({ length: 24 }, (_, hour) => {
      const morning = Math.exp(-(((hour - 9) / 2.4) ** 2));
      const afternoon = 0.7 * Math.exp(-(((hour - 15) / 3) ** 2));
      const signIns =
        (row > 4 ? 24 : 120) * (morning + afternoon) * (0.75 + 0.4 * noise(row, 3.7)) +
        9 * noise(row * 24 + hour, 12.9);
      return {
        day,
        hour: `${String(hour).padStart(2, '0')}:00`,
        signIns: row === 1 && hour === 9 ? 164 : Math.round(signIns),
      };
    })
  );

/** How many members of a group are active in a week after its start. */
export interface Return {
  readonly start: string;
  readonly week: string;
  readonly active: number | null;
}

/** Newer groups have fewer weeks. */
export const returns: readonly Return[] = ['4 May', '11 May', '18 May', '25 May', '1 Jun', '8 Jun']
  .flatMap((start, row) =>
    Array.from({ length: 7 - row }, (_, i) => ({
      start,
      week: i ? `Week ${i}` : 'Start',
      active: Math.round(100 * (i ? (0.5 + 0.05 * row) * 0.88 ** i + 0.12 : 1)) / 100,
    }))
  );

/** The sign-ins of a day. */
export interface SignIns {
  readonly day: Date;
  readonly signIns: number | null;
}

/** Days from 1 June 2026. Two of them are missing. */
export function signIns(count: number): SignIns[] {
  return Array.from({ length: count }, (_, row) => ({
    day: new Date(Date.UTC(2026, 5, 1 + row)),
    signIns: Math.round(420 * (row % 7 > 4 ? 0.3 : 1) * (0.6 + 0.5 * noise(row, 5.3))),
  })).filter((_, row) => row !== 10 && row !== 11);
}

/** The members of a plan, by how they pay. */
export interface Plan {
  readonly plan: string;
  readonly yearly: number | null;
  readonly monthly: number | null;
  readonly trial: number | null;
}

export const plans: readonly Plan[] = [
  { plan: 'Company', yearly: 210, monthly: 64, trial: 18 },
  { plan: 'Team', yearly: 148, monthly: 131, trial: 42 },
  { plan: 'Public administration', yearly: 96, monthly: 12, trial: 5 },
  { plan: 'School', yearly: 61, monthly: 38, trial: 27 },
  { plan: 'Personal', yearly: 14, monthly: 72, trial: 55 },
];

/** How long a route needs for half, for 90 and for 99 of 100 requests. */
export interface Route {
  readonly route: string;
  readonly p50: number | null;
  readonly p90: number | null;
  readonly p99: number | null;
}

export const routes: readonly Route[] = [
  { route: '/members', p50: 12, p90: 38, p99: 180 },
  { route: '/invitations', p50: 18, p90: 44, p99: 96 },
  { route: '/reports/:id', p50: 64, p90: 210, p99: 1400 },
  { route: '/search', p50: 31, p90: 90, p99: 260 },
];

/** What happens to the invitations of a month. */
export const ways = [
  { from: 'Sent', to: 'Opened', value: 820 },
  { from: 'Sent', to: 'Not opened', value: 180 },
  { from: 'Opened', to: 'Joined', value: 610 },
  { from: 'Opened', to: 'Declined', value: 150 },
  { from: 'Opened', to: 'No answer', value: 60 },
] as const;

/** An invoice from the day on which it goes out to the day on which it is due. */
export interface Bill {
  readonly customer: string;
  readonly issued: Date;
  readonly due: Date;
  readonly amount: number | null;
}

const june = (day: number) => new Date(Date.UTC(2026, 5, day));
/** The day on which the invoices are read. */
export const BILLS_READ: Date = june(24);
export const bills: readonly Bill[] = [
  { customer: 'Globex', issued: june(-16), due: june(13), amount: 5200 },
  { customer: 'Initech', issued: june(-8), due: june(22), amount: 860 },
  { customer: 'Umbrella', issued: june(10), due: june(24), amount: 1480 },
  { customer: 'Hooli', issued: june(1), due: june(30), amount: 3900 },
  { customer: 'Stark Industries', issued: june(20), due: june(50), amount: 12_750 },
];

/** Durations in milliseconds, with a few slow ones. */
export function durations(count: number, middle: number, seed: number): number[] {
  return Array.from({ length: count }, (_, row) => {
    const [a, b] = [noise(row, seed), noise(row, seed * 3.1)];
    return Math.round(middle * (0.6 + 0.5 * (a + b)) + (a > 0.94 ? middle * 1.4 * b : 0));
  });
}

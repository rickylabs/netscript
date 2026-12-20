/** Example for the guide: documents wait for one printer. */
import type { Act, Fact } from './types.ts';

/** One document takes this long. */
export const PRINT = 1_200;

export interface Print {
  readonly t: number;
  readonly next: number;
  readonly line: readonly number[];
  readonly busy: { readonly n: number; readonly endAt: number } | null;
  readonly done: readonly number[];
  readonly log: readonly Fact[];
}
export const start = (): Print => ({ t: 0, next: 1, line: [], busy: null, done: [], log: [] });

const note = (s: Print, k: string, n: number): Print => ({
  ...s,
  log: [...s.log, { t: s.t, k, n } as Fact],
});

/** The printer takes the oldest document. */
const take = (s: Print): Print => {
  if (s.busy || !s.line.length) return s;
  const [n, ...line] = s.line;
  return note({ ...s, line, busy: { n, endAt: s.t + PRINT } }, 'taken', n);
};
const finish = (s: Print): Print => {
  const { n } = s.busy!;
  return take(note({ ...s, busy: null, done: [...s.done, n] }, 'printed', n));
};

export function send(s: Print, a: Act): Print {
  if (a.k !== 'add') return s;
  return take(note({ ...s, next: s.next + 1, line: [...s.line, s.next] }, 'added', s.next));
}
export function advance(s: Print, t: number): Print {
  while (s.busy && s.busy.endAt <= t) s = finish({ ...s, t: s.busy.endAt });
  return t > s.t ? { ...s, t } : s;
}

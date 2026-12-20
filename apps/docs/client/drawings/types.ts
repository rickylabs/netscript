/** Shared by the pure models and the drawings. No DOM in here. */

/** Something the reader does. */
export interface Act {
  k: string;
  v?: number;
}
/** Something that happened. Facts are only ever added, so together they are the reader's own run. */
export interface Fact extends Details {
  t: number;
  k: string;
  n?: number;
}
/** Each kind of fact has only the details that its sentence needs, so check `k` before you read one. */
export interface Details {
  /** Jobs: the attempt, the attempts so far, the run, whether the email was sent. */
  try: number;
  times: number;
  id: number;
  mailed: boolean;
  /** A wait in milliseconds. */
  ms: number;
  /** Streams: item, value, positions, and updates that were lost or missed. */
  i: number;
  v: number;
  pos: number;
  end: number;
  at: number;
  lost: number;
  missed: number;
  /** Workflow: the clock, a deadline, and what was open or too late. */
  c: number;
  due: number;
  open: number;
  after: boolean;
  over: number;
}
export interface Model<S> {
  start(seed: number): S;
  /** A reader's action. */
  send(s: S, a: Act): S;
  /** Let the clock run to `t`. */
  advance(s: S, t: number): S;
}

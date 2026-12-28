/**
 * A queue, two workers and an external API, with the times of the real worker. All times are in
 * seconds. It knows nothing about the page, so a test can run it.
 */

/** A worker renews its lease while the code runs. */
const LEASE = 60;
const RENEWAL = 20;
/** The queue looks again this long after a lease has ended. */
const REDELIVERY = 1;
const DELIVERY = .6;
const CALL = 8;
const REFUSAL = 1.25;
const RETRIES = 3;
const RETRY_DELAY = 1;
/** Older jobs are forgotten once there are many. */
const KEPT_JOBS = 40;
const KEPT_TIME = 84;

export type WorkerIndex = 0 | 1;
const WORKERS: readonly WorkerIndex[] = [0, 1];

/** A request to the external API. */
export interface Call {
  readonly job: Job;
  readonly from: number;
  readonly to: number;
  readonly refused: boolean;
  /** The same call came before, so the API returns its first answer. */
  readonly repeated: boolean;
}

/** One worker runs a job. */
export interface Attempt {
  readonly worker: WorkerIndex;
  readonly from: number;
  to?: number;
  end?: 'done' | 'failed' | 'stopped';
  retries: number;
  retryAt?: number;
  call?: Call;
  renewAt: number;
  /** Nobody renews the lease of a stopped worker, so it ends here. */
  leaseEnd: number;
}

export interface Job {
  readonly number: number;
  readonly from: number;
  readonly attempts: Attempt[];
  /** The attempt that runs now. */
  running?: Attempt;
  takeAt: number;
  to?: number;
}

/** A time in which a worker does not run, or in which the API refuses calls. */
export interface Outage {
  readonly from: number;
  to: number;
}

export interface Stop extends Outage {
  readonly worker: WorkerIndex;
}

export class JobSystem {
  time = 0;
  jobs: Job[] = [];
  calls: Call[] = [];
  readonly stops: Stop[] = [];
  readonly outages: Outage[] = [];
  readonly isUp: [boolean, boolean] = [true, true];
  accepts = true;
  #count = 0;
  readonly #ended: (job: Job, attempt: Attempt) => void;

  /** `ended` hears about each job that has left the queue. */
  constructor(ended: (job: Job, attempt: Attempt) => void = () => {}) {
    this.#ended = ended;
  }

  /** A job waits or runs, or a call is open. */
  get isBusy(): boolean {
    return this.jobs.some(({ to }) => to === undefined) || this.#hasCall;
  }

  /** Every job waits for the end of a lease. */
  get isWaiting(): boolean {
    return !this.jobs.some(({ running }) => running) && !this.#hasCall;
  }

  get allUp(): boolean {
    return this.isUp.every(Boolean);
  }

  get #hasCall(): boolean {
    return this.calls.some(({ to }) => this.time < to);
  }

  enqueue(): void {
    const from = this.time;
    this.jobs.push({ number: ++this.#count, from, takeAt: from + DELIVERY, attempts: [] });
  }

  /** Stop the worker that has a job, or the first one. */
  stopWorker(): { worker: WorkerIndex; job?: Job } {
    const job = this.jobs.find(({ running }) => running);
    const attempt = job?.running;
    if (job && attempt) {
      attempt.to = this.time;
      attempt.end = 'stopped';
      attempt.call = undefined;
      job.running = undefined;
      job.takeAt = attempt.leaseEnd + REDELIVERY;
    }
    const worker = attempt?.worker ?? 0;
    this.isUp[worker] = false;
    this.stops.push({ worker, from: this.time, to: Infinity });
    return { worker, job };
  }

  startWorkers(): void {
    this.isUp.fill(true);
    for (const stop of this.stops) stop.to = Math.min(stop.to, this.time);
  }

  refuseCalls(): void {
    this.accepts = false;
    this.outages.push({ from: this.time, to: Infinity });
  }

  acceptCalls(): void {
    this.accepts = true;
    this.outages.at(-1)!.to = this.time;
  }

  step(seconds: number): void {
    this.time += seconds;
    for (const job of this.jobs) {
      if (job.running) this.#run(job, job.running);
      else if (job.to === undefined && this.time >= job.takeAt) this.#take(job);
    }
    if (this.jobs.length <= KEPT_JOBS) return;
    const oldest = this.time - KEPT_TIME;
    this.jobs = this.jobs.filter(({ to = Infinity }) => to > oldest);
    this.calls = this.calls.filter(({ to }) => to > oldest);
  }

  #take(job: Job): void {
    const from = this.time;
    const worker = WORKERS.find((index) =>
      this.isUp[index] && !this.jobs.some(({ running }) => running?.worker === index)
    );
    if (worker === undefined) return;
    job.running = {
      worker,
      from,
      retries: 0,
      renewAt: from + RENEWAL,
      leaseEnd: from + LEASE,
    };
    job.attempts.push(job.running);
    this.#call(job, job.running);
  }

  #run(job: Job, attempt: Attempt): void {
    const { time } = this;
    if (time >= attempt.renewAt) {
      attempt.renewAt += RENEWAL;
      attempt.leaseEnd = time + LEASE;
    }
    if (attempt.retryAt !== undefined && time >= attempt.retryAt) {
      attempt.retryAt = undefined;
      this.#call(job, attempt);
    }
    const { call } = attempt;
    if (!call || time < call.to) return;
    attempt.call = undefined;
    if (call.refused && attempt.retries++ < RETRIES) {
      attempt.retryAt = time + RETRY_DELAY;
      return;
    }
    attempt.to = job.to = time;
    attempt.end = call.refused ? 'failed' : 'done';
    job.running = undefined;
    this.#ended(job, attempt);
  }

  #call(job: Job, attempt: Attempt): void {
    const refused = !this.accepts;
    const call: Call = {
      job,
      from: this.time,
      to: this.time + (refused ? REFUSAL : CALL),
      refused,
      repeated: !refused && this.calls.some((other) => other.job === job && !other.refused),
    };
    this.calls.push(call);
    attempt.call = call;
  }
}

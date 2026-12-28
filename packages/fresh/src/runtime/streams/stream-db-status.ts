/** Ordered, isolated notification of StreamDB status changes. @module */

import type { NetScriptStreamDBFailure, NetScriptStreamDBStatus } from './create-stream-db.ts';

/** Receives one status after it changed, and the failure when the status is `failed`. */
export type StreamDBStatusListener = (
  status: NetScriptStreamDBStatus,
  failure?: NetScriptStreamDBFailure,
) => void;

/** Status of one StreamDB consumer and the listeners that follow it. */
export interface StreamDBStatusTracker {
  /** Status after the latest change. */
  readonly current: NetScriptStreamDBStatus;
  /** Record a status; an equal status or a closed tracker changes nothing. */
  set(status: Exclude<NetScriptStreamDBStatus, 'failed'>): void;
  /** Record `failed` together with its cause. */
  fail(failure: NetScriptStreamDBFailure): void;
  /** Report `stopped` as the last change and release the listeners. */
  close(): void;
  /** Follow later changes; the returned function ends the subscription. */
  subscribe(listener: StreamDBStatusListener): () => void;
}

interface Subscription {
  readonly listener: StreamDBStatusListener;
}

interface Change {
  readonly status: NetScriptStreamDBStatus;
  readonly failure?: NetScriptStreamDBFailure;
  readonly audience: readonly Subscription[];
}

function reportListenerError(error: unknown): void {
  console.error('StreamDB status listener failed', error);
}

function notify(listener: StreamDBStatusListener, { status, failure }: Change): void {
  try {
    // An async function satisfies the listener type, so its rejection is caught here as well.
    const result: unknown = failure ? listener(status, failure) : listener(status);
    if (result instanceof Promise) result.catch(reportListenerError);
  } catch (error) {
    reportListenerError(error);
  }
}

/** Create a tracker that starts at `idle`. */
export function createStreamDBStatusTracker(): StreamDBStatusTracker {
  const subscriptions = new Set<Subscription>();
  let current: NetScriptStreamDBStatus = 'idle';
  let changes: Change[] = [];
  let delivering = false;
  let closed = false;

  function record(status: NetScriptStreamDBStatus, failure?: NetScriptStreamDBFailure): void {
    current = status;
    changes.push({ status, failure, audience: [...subscriptions] });
  }

  function deliver(): void {
    // A listener may stop or restart the consumer. Its change waits until every
    // listener received the current one, which keeps the order equal for all.
    if (delivering) return;
    delivering = true;
    for (let change = changes.shift(); change; change = changes.shift()) {
      for (const subscription of change.audience) {
        if (closed && change.status !== 'stopped') break;
        if (subscriptions.has(subscription)) notify(subscription.listener, change);
      }
    }
    delivering = false;
    if (closed) subscriptions.clear();
  }

  function change(status: NetScriptStreamDBStatus, failure?: NetScriptStreamDBFailure): void {
    if (closed || status === current) return;
    record(status, failure);
    deliver();
  }

  return {
    get current() {
      return current;
    },
    set: (status) => change(status),
    fail: (failure) => change('failed', failure),
    close() {
      if (closed) return;
      closed = true;
      changes = [];
      if (current !== 'stopped') record('stopped');
      deliver();
    },
    subscribe(listener) {
      if (closed) return () => {};
      const subscription = { listener };
      subscriptions.add(subscription);
      return () => {
        subscriptions.delete(subscription);
      };
    },
  };
}

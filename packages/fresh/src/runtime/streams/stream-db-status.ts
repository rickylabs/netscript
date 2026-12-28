/** Ordered, isolated notification of StreamDB status changes. @module */

import type { NetScriptStreamDBStatus } from './create-stream-db.ts';

/** Receives one status after it changed. */
export type StreamDBStatusListener = (status: NetScriptStreamDBStatus) => void;

/** Status of one StreamDB consumer and the listeners that follow it. */
export interface StreamDBStatusTracker {
  /** Status after the latest change. */
  readonly current: NetScriptStreamDBStatus;
  /** Record a status; an equal status or a closed tracker changes nothing. */
  set(status: NetScriptStreamDBStatus): void;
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
  readonly audience: readonly Subscription[];
}

function reportListenerError(error: unknown): void {
  console.error('StreamDB status listener failed', error);
}

function notify(listener: StreamDBStatusListener, status: NetScriptStreamDBStatus): void {
  try {
    // An async function satisfies the listener type, so its rejection is caught here as well.
    const result: unknown = listener(status);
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

  function record(status: NetScriptStreamDBStatus): void {
    current = status;
    changes.push({ status, audience: [...subscriptions] });
  }

  function deliver(): void {
    // A listener may stop or restart the consumer. Its change waits until every
    // listener received the current one, which keeps the order equal for all.
    if (delivering) return;
    delivering = true;
    for (let change = changes.shift(); change; change = changes.shift()) {
      for (const subscription of change.audience) {
        if (closed && change.status !== 'stopped') break;
        if (subscriptions.has(subscription)) notify(subscription.listener, change.status);
      }
    }
    delivering = false;
    if (closed) subscriptions.clear();
  }

  return {
    get current() {
      return current;
    },
    set(status) {
      if (closed || status === current) return;
      record(status);
      deliver();
    },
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

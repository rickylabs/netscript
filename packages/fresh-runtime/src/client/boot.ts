// Marker protocol adapted from @frsh/fresh dist/client/islands.js. See THIRD_PARTY_NOTICES.md.
import { reconcileHead } from './head.ts';
import type { IslandStateEntry } from './islands.ts';
import { installPartials } from './partials-engine.ts';
import { Slots } from './slot.ts';
import type { Signal } from './signals.ts';

/** Values reconstructed by the server's inline module. */
export interface BootState {
  /** Top-level island components and public props. */
  islands: readonly IslandStateEntry[];
  /** Reactive bindings indexed by signal markers. */
  signals: readonly Signal<unknown>[];
  /** Event groups indexed by f-eh attributes. */
  events: readonly (readonly { event: string; handler: (event: Event) => void }[])[];
}

const active = new WeakMap<ParentNode, () => void>();

/** Mount islands and connect server-rendered bindings. Return a disposer for DOM subscriptions. */
export function boot(data: BootState, root: ParentNode = document): () => void {
  const existing = active.get(root);
  if (existing) return existing;
  reconcileHead(root);
  const slots = new Slots();
  const lifetime = new AbortController();
  function dispose() {
    if (lifetime.signal.aborted) return;
    active.delete(root);
    lifetime.abort();
    slots.dispose();
  }
  try {
    active.set(root, dispose);
    slots.bind([root], data);
    if (root === document) {
      installPartials(slots, lifetime.signal);
      globalThis.addEventListener('pagehide', (event) => {
        if (!event.persisted) dispose();
      }, { signal: lifetime.signal });
    }
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}

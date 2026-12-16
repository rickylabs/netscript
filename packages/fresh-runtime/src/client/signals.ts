// The signal wire format follows @frsh/fresh dist/server/serialization.js. See THIRD_PARTY_NOTICES.md.
import { useEffect, useState } from 'preact/hooks';

/** Minimal live value shared by DOM bindings and event factories. */
export interface Signal<T> {
  /** Current value. Assigning a different value notifies subscribers. */
  value: T;
  /** Read the value without subscribing. */
  peek(): T;
  /** Immediately receive the current value. Return a function that stops updates. */
  subscribe(listener: (value: T) => void): () => void;
}

/** Create a serializable live value without importing the legacy Preact signals adapter. */
export function signal<T>(initial: T): Signal<T> {
  let value = initial;
  const listeners = new Set<(value: T) => void>();
  const cell: Signal<T> & { brand: symbol } = {
    brand: Symbol.for('preact-signals'),
    get value() {
      return value;
    },
    set value(next: T) {
      if (Object.is(value, next)) return;
      value = next;
      for (const notify of [...listeners]) notify(next);
    },
    peek: () => value,
    subscribe(listener) {
      listeners.add(listener);
      listener(value);
      return () => listeners.delete(listener);
    },
  };
  return cell;
}

/** Keep a signal for the lifetime of an island component and rerender when it changes. */
export function useSignal<T>(initial: T): Signal<T> {
  const [cell] = useState(() => signal(initial));
  const [, update] = useState(initial);
  useEffect(() => cell.subscribe((value) => update(() => value)), [cell]);
  return cell;
}

// Adapted from Fresh's Preact property setter. See THIRD_PARTY_NOTICES.md.
export function bindProperty(element: Element, key: string, cell: Signal<unknown>): () => void {
  return cell.subscribe((value) => {
    if (/^on/i.test(key) || ['innerHTML', 'outerHTML', 'srcdoc', '__proto__'].includes(key)) {
      throw new TypeError('Unsafe signal property');
    }
    if (
      element instanceof HTMLElement && key in element &&
      !['list', 'form', 'type', 'width', 'height', 'href', 'download'].includes(key)
    ) {
      if (Reflect.set(element, key, value ?? '')) return;
    }
    if (value == null || value === false && !key.startsWith('aria-') && !key.startsWith('data-')) {
      element.removeAttribute(key);
    } else element.setAttribute(key, String(value));
  });
}

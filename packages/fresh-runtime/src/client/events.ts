// Adapted from @frsh/fresh dist/client/events.js. See THIRD_PARTY_NOTICES.md.
import { factory } from '../entrypoints/serializable.ts';
import type { Signal } from './signals.ts';

function builtin<Args extends unknown[]>(
  name: string,
  create: (...args: Args) => (event: Event) => void,
) {
  return Object.assign(factory(create), {
    __FRESH_SERIALIZABLE_FUNCTION: { specifier: '@netscript/fresh-runtime/events', export: name },
  });
}

/** Set a signal to a fixed value when an event fires. */
export const setValue: <T>(cell: Signal<T>, value: T) => (event: Event) => void = builtin(
  'setValue',
  <T>(cell: Signal<T>, value: T) => () => {
    cell.value = value;
  },
);

/** Invert a boolean signal. */
export const toggle: (cell: Signal<boolean>) => (event: Event) => void = builtin(
  'toggle',
  (cell: Signal<boolean>) => () => {
    cell.value = !cell.peek();
  },
);

/** Increment or decrement a signal, optionally clamping the result to inclusive limits. */
export const add: (
  cell: Signal<number>,
  delta: number,
  limits?: { min?: number; max?: number },
) => (event: Event) => void = builtin(
  'add',
  (cell: Signal<number>, delta: number, limits: { min?: number; max?: number } = {}) => () => {
    cell.value = Math.max(
      limits.min ?? -Infinity,
      Math.min(limits.max ?? Infinity, cell.peek() + delta),
    );
  },
);

/** Read an event target property using the signal's current value to select the conversion. */
export const setFromProp: <T>(cell: Signal<T>, key: string) => (event: Event) => void = builtin(
  'setFromProp',
  (cell: Signal<unknown>, key: string) => (event: Event) => {
    if (!event.target) return;
    const raw = Reflect.get(event.target, key);
    const sample = cell.peek();
    switch (typeof sample) {
      case 'number':
        cell.value = Number(raw);
        break;
      case 'string':
        cell.value = String(raw);
        break;
      case 'boolean':
        cell.value = Boolean(raw);
        break;
      case 'bigint':
        cell.value = BigInt(raw);
        break;
      default:
        cell.value = sample instanceof Date ? new Date(raw) : raw;
    }
  },
);

/**
 * What a reader does with a chart. Each state holds values of the axis and no pixels.
 *
 * @example
 * ```ts
 * import type { ChartState } from '@netscript/charts/questions';
 *
 * const pinned: ChartState = { name: 'pinned', pin: 'Basel' };
 * ```
 */
export type ChartState =
  | { readonly name: 'idle' }
  | { readonly name: 'inspecting'; readonly at: string }
  | { readonly name: 'pinned'; readonly pin: string }
  | { readonly name: 'comparing'; readonly pin: string; readonly at: string };

/**
 * An action of a pointer, a finger or a key. `at` is the key of a value on the axis.
 *
 * @example
 * ```ts
 * import type { ChartEvent } from '@netscript/charts/questions';
 *
 * const press: ChartEvent = { type: 'press', at: 'Basel' };
 * ```
 */
export type ChartEvent =
  | { readonly type: 'point'; readonly at: string }
  | { readonly type: 'press'; readonly at: string }
  | { readonly type: 'leave' }
  | { readonly type: 'escape' };

const IDLE: ChartState = { name: 'idle' };

/**
 * Return the state that follows an action. The function has no access to the document.
 *
 * @example
 * ```ts
 * import { nextChartState } from '@netscript/charts/questions';
 *
 * const state = nextChartState({ name: 'pinned', pin: 'Basel' }, { type: 'point', at: 'Bern' });
 * // { name: 'comparing', pin: 'Basel', at: 'Bern' }
 * ```
 *
 * @param state The present state.
 * @param event The action of the reader.
 * @returns The next state. The present state is not changed.
 */
export function nextChartState(state: ChartState, event: ChartEvent): ChartState {
  if (event.type === 'escape') return IDLE;
  if (state.name === 'idle' || state.name === 'inspecting') {
    if (event.type === 'point') return { name: 'inspecting', at: event.at };
    if (event.type === 'press') return { name: 'pinned', pin: event.at };
    return IDLE;
  }
  const { pin } = state;
  if (event.type === 'leave') return { name: 'pinned', pin };
  if (event.type === 'press') {
    return event.at === pin
      ? { name: 'inspecting', at: event.at }
      : { name: 'pinned', pin: event.at };
  }
  return event.at === pin ? { name: 'pinned', pin } : { name: 'comparing', pin, at: event.at };
}

/**
 * The state of one chart, or of several charts that mark the same moment.
 *
 * @example
 * ```ts
 * import { createChartLink } from '@netscript/charts/questions';
 *
 * const link = createChartLink();
 * const stop = link.listen(() => console.log(link.state.name));
 * link.send({ type: 'point', at: 'Basel' });
 * stop();
 * ```
 */
export interface ChartLink {
  /** The present state. */
  readonly state: ChartState;
  /** Change the state with an action. */
  send(event: ChartEvent): void;
  /** Run a function after each change. The result stops it. */
  listen(run: () => void): () => void;
}

/**
 * Create the state that one chart or several linked charts use.
 *
 * @example
 * ```ts
 * import { createChartLink } from '@netscript/charts/questions';
 *
 * const link = createChartLink();
 * ```
 *
 * @returns A state that starts as `idle`.
 */
export function createChartLink(): ChartLink {
  const listeners = new Set<() => void>();
  let state = IDLE;
  return {
    get state(): ChartState {
      return state;
    },
    send(event): void {
      const next = nextChartState(state, event);
      if (JSON.stringify(next) === JSON.stringify(state)) return;
      state = next;
      for (const run of listeners) run();
    },
    listen(run): () => void {
      listeners.add(run);
      return () => void listeners.delete(run);
    },
  };
}

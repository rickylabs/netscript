import type {
  RefObject,
  TargetedKeyboardEvent,
  TargetedMouseEvent,
  TargetedPointerEvent,
} from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { ChartLink } from '../../domain/state.ts';
import type { AxisRange, ChartModel } from '../../model/chart-model.ts';
import { closestRow, rowOf } from '../../model/reading.ts';

/** What a chart needs to follow a pointer, a finger and the keys. */
export interface ReadingOptions {
  readonly root: RefObject<HTMLElement | null>;
  readonly frame: RefObject<HTMLElement | null>;
  readonly model: ChartModel;
  readonly link: ChartLink;
  readonly visible: { readonly current: AxisRange };
}

/** The rows that a reader looks at, and the handlers of the plot. */
export interface Reading {
  /** The row under the pointer, the finger or the keys, else the pinned one. -1 without one. */
  readonly row: number;
  /** The pinned row, or -1. */
  readonly pin: number;
  /** A reader points at a value or has pinned one. */
  readonly held: boolean;
  readonly move: (event: TargetedPointerEvent<HTMLElement>) => void;
  readonly down: (event: TargetedPointerEvent<HTMLElement>) => void;
  readonly click: (event: TargetedMouseEvent<HTMLElement>) => void;
  readonly leave: (event: TargetedPointerEvent<HTMLElement>) => void;
  readonly focus: (event: { readonly currentTarget: HTMLElement }) => void;
  readonly read: (row: number) => void;
  readonly blur: () => void;
  readonly key: (event: TargetedKeyboardEvent<HTMLElement>) => void;
}

/** Connect a chart with the state machine of its reader. */
export function useReading(options: ReadingOptions): Reading {
  const { root, frame, model, link, visible } = options;
  const { state } = link;
  const held = state.name !== 'idle';
  const pin = rowOf(model, 'pin' in state ? state.pin : undefined);
  const row = 'at' in state ? rowOf(model, state.at) : pin;
  const last = model.shown[1];
  const touch = useRef<{ readonly before: string } | undefined>(undefined);

  useEffect(() => {
    if (!held) return;
    const away = (event: PointerEvent) => {
      const { target } = event;
      if (target instanceof Node && root.current?.contains(target)) return;
      link.send({ type: 'escape' });
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [held, link]);

  // A pointer passes many rows, so the marks get an attribute and are not rendered again.
  useLayoutEffect(() => {
    const marks = frame.current?.querySelector('[data-part="marks"]');
    if (!marks) return;
    for (const mark of marks.querySelectorAll('[data-on]')) mark.removeAttribute('data-on');
    for (const read of new Set([row, pin])) {
      if (read < 0) continue;
      for (const mark of marks.querySelectorAll(`[data-row="${read}"]`)) {
        mark.setAttribute('data-on', '');
      }
    }
  }, [row, pin, model]);

  const send = (type: 'point' | 'press', key: string | undefined) => {
    if (key !== undefined) link.send({ type, at: key });
  };
  const under = (event: TargetedMouseEvent<HTMLElement>): string | undefined => {
    const box = event.currentTarget.getBoundingClientRect();
    const part = (event.clientX - box.left) / box.width;
    const fromRight = getComputedStyle(event.currentTarget).direction === 'rtl';
    const [from, to] = visible.current;
    return model.keys[closestRow(model, from + (fromRight ? 1 - part : part) * (to - from))];
  };
  return {
    row,
    pin,
    held,
    move: (event) => {
      if (event.pointerType === 'mouse' || event.buttons) send('point', under(event));
    },
    down: (event) => {
      const now = link.state;
      touch.current = undefined;
      if (event.pointerType === 'mouse') return;
      touch.current = { before: 'at' in now ? now.at : 'pin' in now ? now.pin : '' };
      send('point', under(event));
    },
    click: (event) => {
      const key = under(event);
      // The first tap reads a value, and the second one on the same value pins it.
      if (!touch.current || key === touch.current.before) send('press', key);
    },
    leave: (event) => {
      if (event.pointerType === 'mouse') link.send({ type: 'leave' });
    },
    focus: ({ currentTarget }) => {
      if (currentTarget.matches(':focus-visible')) send('point', model.keys[row < 0 ? last : row]);
    },
    read: (next) => send('point', model.keys[next]),
    blur: () => link.send({ type: 'leave' }),
    key: (event) => {
      if (event.key === 'Escape') link.send({ type: 'escape' });
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      send('press', model.keys[row < 0 ? last : row]);
    },
  };
}

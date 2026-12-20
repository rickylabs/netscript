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
import { inBrowser } from '../../runtime/environment.ts';

/** What a chart needs to follow a pointer, a finger and the keys. */
export interface ReadingOptions {
  readonly root: RefObject<HTMLElement | null>;
  readonly frame: RefObject<HTMLElement | null>;
  readonly model: ChartModel;
  readonly link: ChartLink;
  readonly visible: { current: AxisRange };
}

/** The rows that a reader looks at, and the handlers of the plot. */
export interface Reading {
  /** The row under the pointer, the finger or the keys, else the pinned one. -1 without one. */
  readonly row: number;
  /** The pinned row, or -1. */
  readonly pin: number;
  /** A reader points at a value or has pinned one. */
  readonly held: boolean;
  /** The handlers of the plot for a pointer and a finger. */
  readonly pointer?: PointerHandlers;
  /** The handlers of the slider for the keys. */
  readonly keys: KeyHandlers;
}

interface PointerHandlers {
  onPointerEnter(event: TargetedPointerEvent<HTMLElement>): void;
  onPointerMove(event: TargetedPointerEvent<HTMLElement>): void;
  onPointerDown(event: TargetedPointerEvent<HTMLElement>): void;
  onClick(event: TargetedMouseEvent<HTMLElement>): void;
  onPointerLeave(event: TargetedPointerEvent<HTMLElement>): void;
}

interface KeyHandlers {
  onFocus(event: { readonly currentTarget: HTMLElement }): void;
  onInput(event: { readonly currentTarget: HTMLInputElement }): void;
  onBlur(): void;
  onKeyDown(event: TargetedKeyboardEvent<HTMLElement>): void;
}

/** Connect a chart with the state machine of its reader. */
export function useReading(options: ReadingOptions): Reading {
  const { root, frame, model, link, visible } = options;
  const { state } = link;
  const held = state.name !== 'idle';
  const pin = rowOf(model, 'pin' in state ? state.pin : undefined);
  const row = 'at' in state ? rowOf(model, state.at) : pin;
  const present = model.keys[row < 0 ? model.shown[1] : row];
  const touch = useRef<{ readonly before: string | undefined } | undefined>(undefined);
  const fromRight = useRef(false);

  useEffect(() => {
    const { current } = root;
    // In a narrow chart, the values lie over the key. A click on the chart itself removes them, and
    // only a click: after a press, the key would be back in time to get the click.
    const away = ({ type, target }: Event) => {
      if (type === 'click' ? target === current : !current?.contains(target as Node)) {
        link.send({ type: 'escape' });
      }
    };
    document.addEventListener('pointerdown', away);
    current?.addEventListener('click', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      current?.removeEventListener('click', away);
    };
  }, [link]);

  // The figure around the plot is not rendered again.
  useLayoutEffect(() => {
    if (root.current) root.current.dataset.state = state.name;
  }, [state.name]);

  // A pointer passes many rows, so only the marks of two rows get an attribute, without a render.
  useLayoutEffect(() => {
    // A group names all of its rows.
    const read = `[data-row~="${row}"],[data-row~="${pin}"]`;
    const marks = frame.current?.querySelectorAll(read) ?? [];
    for (const mark of marks) mark.setAttribute('data-on', '');
    return () => {
      for (const mark of marks) mark.removeAttribute('data-on');
    };
  }, [row, pin, model]);

  const send = (type: 'point' | 'press', key: string | undefined) => {
    if (key !== undefined) link.send({ type, at: key });
  };
  const under = (event: TargetedMouseEvent<HTMLElement>): string | undefined => {
    const box = event.currentTarget.getBoundingClientRect();
    const part = (event.clientX - box.left) / box.width;
    const [from, to] = visible.current;
    return model
      .keys[closestRow(model, from + (fromRight.current ? 1 - part : part) * (to - from))];
  };
  return {
    row,
    pin,
    held,
    pointer: inBrowser({
      onPointerEnter({ currentTarget }) {
        fromRight.current = getComputedStyle(currentTarget).direction === 'rtl';
      },
      onPointerMove(event) {
        if (event.pointerType === 'mouse' || event.buttons) send('point', under(event));
      },
      onPointerDown(event) {
        const touches = event.pointerType !== 'mouse';
        touch.current = touches ? { before: model.keys[row] } : undefined;
        if (touches) send('point', under(event));
      },
      onClick(event) {
        const key = under(event);
        // The first tap reads a value, and the second one on the same value pins it.
        if (!touch.current || key === touch.current.before) send('press', key);
      },
      onPointerLeave(event) {
        if (event.pointerType === 'mouse') link.send({ type: 'leave' });
      },
    }),
    keys: {
      onFocus({ currentTarget }) {
        if (currentTarget.matches(':focus-visible')) send('point', present);
      },
      onInput: ({ currentTarget }) => send('point', model.keys[Number(currentTarget.value)]),
      onBlur: () => link.send({ type: 'leave' }),
      onKeyDown(event) {
        if (event.key === 'Escape') link.send({ type: 'escape' });
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        send('press', present);
      },
    },
  };
}

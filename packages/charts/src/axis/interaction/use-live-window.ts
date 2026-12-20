import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { AxisRange, ChartModel } from '../../model/chart-model.ts';
import { curvesAt, SETTLED } from '../../model/spring.ts';
import { prefersStillness } from '../../runtime/motion.ts';

/** The window ends a little in the past, so the newest row arrives before the line reaches it. */
const LATE = 1400;

/** What the window of a live chart needs. */
export interface LiveWindowOptions {
  readonly frame: RefObject<HTMLElement | null>;
  readonly model: ChartModel;
  /** The length of the window in milliseconds. Without it, the chart does not move. */
  readonly live: number | undefined;
  readonly visible: { current: AxisRange };
}

/**
 * Move the window of a chart with the clock, while the chart is on the screen. A chart that a
 * reader holds does no work, and without movement it takes one step each second.
 *
 * @param held A reader looks at a value or has pressed Pause.
 */
export function useLiveWindow(
  { frame, model, live, visible }: LiveWindowOptions,
  held: boolean,
): void {
  const current = useRef({ held, model });
  current.current = { held, model };
  const again = useRef<() => void>(undefined);

  useEffect(() => {
    const element = frame.current;
    if (live === undefined || !element) return;
    let request = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onScreen = true;
    // After a pause, the window runs from where it stood to the present.
    let stood: number | undefined;
    let start = 0;
    let distance = 0;

    const draw = () => {
      const still = prefersStillness();
      const moment = Date.now();
      const clock = still ? moment - moment % 1000 : moment;
      const since = (moment - start) / 1000;
      const { held, model: { units } } = current.current;
      let now = clock + (still || since > SETTLED ? 0 : distance * curvesAt(since).a);
      if (held) now = stood ??= now;
      else if (stood !== undefined) {
        [start, distance] = [moment, stood - clock];
        if (!still) now = stood;
        stood = undefined;
      }
      const to = (now - LATE - units.start) / units.width;
      const from = to - live / units.width;
      visible.current = [from, to];
      element.style.setProperty('--x0', String(from));
      element.style.setProperty('--x1', String(to));
      if (held || !onScreen) return;
      // The browser itself stops the frames of a hidden tab.
      if (still) timer = setTimeout(draw, 1000 - moment % 1000);
      else request = requestAnimationFrame(draw);
    };
    const stop = () => {
      cancelAnimationFrame(request);
      clearTimeout(timer);
    };
    again.current = () => {
      stop();
      draw();
    };
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      again.current?.();
    });
    observer.observe(element);
    return () => {
      again.current = undefined;
      stop();
      observer.disconnect();
    };
  }, [live]);

  // New rows write their own range to the frame, also while the clock stands still.
  useLayoutEffect(() => again.current?.(), [held, model]);
}

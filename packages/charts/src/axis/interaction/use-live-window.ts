import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { AxisRange, ChartModel } from '../../model/chart-model.ts';
import { curvesAt } from '../../model/spring.ts';
import { prefersStillness } from '../../runtime/motion.ts';

/** The window ends a little in the past, so the newest row arrives before the line reaches it. */
const LATE = 1400;

/** What the window of a live chart needs. */
export interface LiveWindowOptions {
  readonly frame: RefObject<HTMLElement | null>;
  readonly model: ChartModel;
  /** The length of the window in milliseconds. Without it, the chart does not move. */
  readonly live: number | undefined;
  /** A reader looks at a value or has pressed Pause. */
  readonly held: boolean;
  readonly visible: { current: AxisRange };
}

/** Move the window of a chart with the clock, while the chart is on the screen. */
export function useLiveWindow({ frame, model, live, held, visible }: LiveWindowOptions): void {
  const current = useRef({ held, model });
  current.current = { held, model };

  useEffect(() => {
    const element = frame.current;
    if (live === undefined || !element) return;
    let request = 0;
    let onScreen = true;
    // After a pause, the window runs from where it stood to the present.
    let back = { distance: 0, start: 0 };
    let stood: number | undefined;

    const draw = () => {
      request = 0;
      const time = performance.now();
      const moment = Date.now();
      const clock = prefersStillness() ? Math.floor(moment / 1000) * 1000 : moment;
      const rest = back.distance * curvesAt((time - back.start) / 1000).a;
      let now = clock + rest;
      if (current.current.held) now = stood ??= now;
      else if (stood !== undefined) {
        back = { distance: stood - clock, start: time };
        now = stood;
        stood = undefined;
      }
      const { units } = current.current.model;
      const to = (now - LATE - units.start) / units.width;
      const from = to - live / units.width;
      visible.current = [from, to];
      element.style.setProperty('--x0', String(from));
      element.style.setProperty('--x1', String(to));
      wake();
    };
    const wake = () => {
      if (onScreen && !document.hidden) request ||= requestAnimationFrame(draw);
    };
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      wake();
    });
    observer.observe(element);
    document.addEventListener('visibilitychange', wake);
    wake();
    return () => {
      cancelAnimationFrame(request);
      observer.disconnect();
      document.removeEventListener('visibilitychange', wake);
    };
  }, [live]);
}

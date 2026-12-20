import { useEffect, useRef } from 'preact/hooks';
import type { Tick } from '../../model/axes/ticks.ts';
import { useRedraw } from '../../runtime/use-redraw.ts';

/** The time of the fade in the stylesheet, and a little more. */
const FADE = 260;

/** A label that is on its way out. */
export interface LeavingTick extends Tick {
  readonly leaving?: boolean;
}

/** Keep labels that have left for the time of their fade. A new unit starts without old ones. */
export function useLeaving(ticks: readonly Tick[], unit: string): readonly LeavingTick[] {
  const seen = useRef({ ticks, unit });
  const forget = () => {
    seen.current = { ticks, unit };
  };
  if (seen.current.unit !== unit) forget();
  const redraw = useRedraw();
  const gone = seen.current.ticks.filter((tick) => !ticks.some(({ key }) => key === tick.key));
  useEffect(() => {
    if (!gone.length) return forget();
    const timer = setTimeout(() => {
      forget();
      redraw();
    }, FADE);
    return () => clearTimeout(timer);
  }, [ticks]);
  return [...ticks, ...gone.map((tick) => ({ ...tick, leaving: true }))];
}

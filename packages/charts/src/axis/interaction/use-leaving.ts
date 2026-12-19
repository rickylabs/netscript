import { useEffect, useReducer, useRef } from 'preact/hooks';
import type { Tick } from '../../model/axes/ticks.ts';

/** The time of the fade in the stylesheet, and a little more. */
const FADE = 260;

/** A label that is on its way out. */
export interface LeavingTick extends Tick {
  readonly leaving?: boolean;
}

/** Keep labels that have left for the time of their fade. A new unit starts without old ones. */
export function useLeaving(ticks: readonly Tick[], unit: string): readonly LeavingTick[] {
  const seen = useRef({ ticks, unit });
  const [, redraw] = useReducer((count: number, _: void) => count + 1, 0);
  if (seen.current.unit !== unit) seen.current = { ticks, unit };
  const now = new Set(ticks.map((tick) => tick.key));
  const gone = seen.current.ticks.filter((tick) => !now.has(tick.key));
  useEffect(() => {
    if (!gone.length) {
      seen.current = { ticks, unit };
      return;
    }
    const timer = setTimeout(() => {
      seen.current = { ticks, unit };
      redraw();
    }, FADE);
    return () => clearTimeout(timer);
  }, [ticks]);
  return [...ticks, ...gone.map((tick) => ({ ...tick, leaving: true }))];
}

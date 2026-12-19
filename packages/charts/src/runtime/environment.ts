import { useEffect, useState } from 'preact/hooks';

/**
 * Fresh stops a page whose component has an event handler outside of an island. The server never
 * calls a handler, so it gets none, and the same component works in both places.
 */
export function inBrowser<Handler>(handler: Handler): Handler | undefined {
  return typeof document === 'undefined' ? undefined : handler;
}

/**
 * Whether the script of the chart runs. The first render of an island must equal the HTML of the
 * server, and a page without a script must not show a control that does nothing.
 */
export function useAwake(): boolean {
  const [awake, setAwake] = useState(false);
  useEffect(() => setAwake(true), []);
  return awake;
}

/**
 * Vite sets `import.meta.env`. Other tools do not have it, and then nothing is reported. A build for
 * production leaves out the code and the texts behind this constant.
 */
export const DEVELOPMENT: boolean | undefined =
  (import.meta as { readonly env?: { readonly DEV?: boolean } }).env?.DEV;

const reported = new Set<string>();

/** Tell a developer once about a problem. A build for production reports nothing. */
export function warnInDevelopment(chart: string, problem: string): void {
  const text = `[@netscript/charts] "${chart}": ${problem}`;
  if (!DEVELOPMENT || reported.has(text)) return;
  reported.add(text);
  // quality-allow: the browser console is the only place that a developer of an app sees.
  console.warn(text);
}

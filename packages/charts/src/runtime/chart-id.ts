import { useId, useState } from 'preact/hooks';

let charts = 0;

/**
 * An id that no other chart of the page has.
 *
 * The scripts of two islands start to count at the same number, and so do two requests for parts of
 * a page. The first render therefore uses the number and the title, like the server did, and the
 * browser takes a new id after it.
 *
 * @param awake Whether the first render of the browser is over.
 */
export function useChartId(title: string, awake: boolean): string {
  const id = useId();
  const [own] = useState(() => ++charts);
  if (awake) return `plot${own}`;
  // An id has no spaces, and a title in any language becomes letters and digits here.
  return `${id}${encodeURIComponent(title)}`.replace(/\W/g, '').slice(0, 40);
}

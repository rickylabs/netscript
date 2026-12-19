import { useEffect, useId, useState } from 'preact/hooks';

let charts = 0;

/**
 * An id that no other chart of the page has.
 *
 * The scripts of two islands start to count at the same number, and so do two requests for parts of
 * a page. The first render therefore uses the number and the title, like the server did, and the
 * browser takes a new id after it.
 */
export function useChartId(title: string): string {
  const id = useId().replace(/\W/g, '');
  const [own, setOwn] = useState('');
  useEffect(() => setOwn(`plot${++charts}`), []);
  if (own) return own;
  let hash = 7;
  for (const letter of title) hash = (hash * 31 + (letter.codePointAt(0) ?? 0)) >>> 0;
  return `${id}${hash.toString(36)}`;
}

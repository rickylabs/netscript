import type { RefObject } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { DEVELOPMENT, warnInDevelopment } from './environment.ts';

/** Turn a text into a short name that an id may contain. */
function hash(text: string): string {
  let sum = 0;
  for (let i = 0; i < text.length; i++) sum = Math.imul(sum, 31) + text.charCodeAt(i) | 0;
  return (sum >>> 0).toString(36);
}

/**
 * The id in front of every id of a chart. The server and the browser compute the same one.
 *
 * A counter would not do that: it starts again in every island, and in every request for a part of
 * a page. So the title, the form and the values tell two charts apart. Two charts that have all of
 * them in common need the property `id`.
 *
 * @param content What the first render shows. Later content does not change the id.
 */
export function useChartId(
  root: RefObject<HTMLElement | null>,
  title: string,
  own: string | undefined,
  content: () => unknown,
): string {
  const [first] = useState(() => `plot${hash(JSON.stringify(content()))}`);
  // The constant never changes while a page runs, so the order of the hooks stays the same.
  if (DEVELOPMENT) {
    useEffect(() => {
      const id = root.current?.querySelector('[data-part="title"]')?.id ?? '';
      if (document.querySelectorAll(`[id="${id}"]`).length < 2) return;
      warnInDevelopment(
        title,
        `Another chart of this page has the same id "${id}", so a screen reader and the fill of ` +
          'an area can use the other chart. Give each of the two charts its own property id.',
      );
    }, []);
  }
  // An id stands in `url(#…)`, where a space or a bracket would end it.
  return own === undefined ? first : own.replace(/[^\w-]/g, '-');
}

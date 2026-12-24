import type { Pages } from './articles.ts';
import { ORIGIN, route } from './files.ts';

export function logical(raw: string, mount: string, source: string): string {
  const url = new URL(raw, ORIGIN + mount + source.slice(1));
  if (url.origin !== ORIGIN || !url.pathname.startsWith(mount)) {
    throw new Error(source + ' mount escape ' + url.href);
  }
  return '/' + url.pathname.slice(mount.length) + url.search + url.hash;
}

export function crawl(
  pages: Pages,
  files: string[],
  mount: string,
  errors: string[],
  sources: Pages = pages,
  /** Pages that this build does not have, and the other one does. */
  elsewhere: readonly string[] = [],
): { checked: number; switches: string[] } {
  const paths = new Set(files.map((f) => '/' + f));
  const switches = new Set<string>();
  let checked = 0;
  for (const [source, page] of Object.entries(sources)) {
    for (const href of page.switches) switches.add(href);
    for (const link of new Set(page.links)) {
      try {
        let url = new URL(link, ORIGIN + mount + source.slice(1));
        if (url.origin !== ORIGIN && link !== page.redirect) continue;
        checked++;
        const seen = new Set<string>();
        while (true) {
          logical(url.href, mount, source);
          const file = decodeURIComponent(url.pathname.slice(mount.length));
          const path = route(file);
          const target = pages[path];
          if (!target && !paths.has('/' + file)) {
            if (elsewhere.includes(path)) break;
            throw new Error(source + ' broken link ' + url.href);
          }
          if (!target?.redirect) {
            const hash = decodeURIComponent(url.hash.slice(1));
            if (hash && !target?.ids.includes(hash)) {
              throw new Error(source + ' broken fragment ' + url.href);
            }
            break;
          }
          if (seen.has(path)) throw new Error(source + ' redirect cycle ' + path);
          seen.add(path);
          const next = new URL(target.redirect, url);
          if (!next.hash) next.hash = url.hash;
          url = next;
        }
      } catch (e) {
        errors.push(mount + ' ' + String(e));
      }
    }
  }
  return { checked, switches: [...switches].sort() };
}

/** Keep the bytes outside canonical URLs, including whitespace in examples. */
export function normalizeAgent(text: string, mount: string, source: string): string {
  return text.replace(/https:\/\/rickylabs\.github\.io\/[^\s<>"')\]]*/g, (raw) => {
    logical(raw, mount, source);
    if (!raw.startsWith(ORIGIN + mount)) throw new Error(source + ' not canonical ' + raw);
    return ORIGIN + '/' + raw.slice((ORIGIN + mount).length);
  });
}

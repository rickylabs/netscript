/** The header: the menu of a phone, the list of chapters, and the name of the current one. */
import { narrow, whenNarrowChanges } from './motion.ts';

/** A chapter has begun when its top has passed this share of the screen. */
const READING_LINE = .3;

export function connectHeader(): void {
  const bar = document.querySelector<HTMLElement>('.bar')!;
  const menu = bar.querySelector<HTMLButtonElement>('.menu')!;
  const where = bar.querySelector<HTMLButtonElement>('.where')!;
  const chapters = bar.querySelector<HTMLElement>('.toc')!;

  const openMenu = (open: boolean) => {
    bar.toggleAttribute('data-open', open);
    menu.ariaExpanded = `${open}`;
    if (narrow.matches) where.ariaExpanded = `${open}`;
    menu.firstElementChild!.toggleAttribute('data-on', open);
  };
  const openChapters = (open: boolean) => {
    bar.toggleAttribute('data-toc', open);
    where.ariaExpanded = `${open}`;
  };
  const close = () => {
    openChapters(false);
    openMenu(false);
  };
  /** Escape leads back to the button that opened a list. */
  let opener = menu;
  menu.addEventListener('click', () => {
    opener = menu;
    openMenu(!bar.hasAttribute('data-open'));
  });
  where.addEventListener('click', () => {
    opener = where;
    // On a phone the chapters stand in the menu.
    if (narrow.matches) openMenu(!bar.hasAttribute('data-open'));
    else openChapters(!bar.hasAttribute('data-toc'));
  });
  chapters.addEventListener('click', close);
  bar.querySelector('.bar__nav')!.addEventListener('click', close);
  document.addEventListener('pointerdown', ({ target }) => {
    if (!bar.contains(target as Node)) openChapters(false);
  });
  bar.addEventListener('keydown', ({ key }) => {
    if (key !== 'Escape' || !bar.matches('[data-toc], [data-open]')) return;
    close();
    opener.focus();
  });
  whenNarrowChanges(close);

  // After the title the header shows a line and the name of the current chapter.
  new IntersectionObserver((entries) => {
    bar.toggleAttribute('data-mark', !entries.at(-1)!.isIntersecting);
  }, { rootMargin: '-64px 0px 0px' }).observe(document.querySelector('.cover .display')!);

  followReader(where.firstElementChild!, [...chapters.querySelectorAll('a')]);
}

/** Name the chapter that the reader is in, also between two of them and after a jump. */
function followReader(name: Element, links: readonly HTMLAnchorElement[]): void {
  const places = new Map<Element, HTMLAnchorElement | undefined>();
  for (const link of links) {
    const chapter = document.querySelector(link.hash);
    if (chapter) places.set(chapter, link);
  }
  // Before the first chapter and after the last one the header names no chapter.
  for (const place of document.querySelectorAll('#top, #close, .foot')) {
    places.set(place, undefined);
  }

  const show = (current?: HTMLAnchorElement) => {
    for (const link of links) {
      if (link === current) link.ariaCurrent = 'true';
      else link.removeAttribute('aria-current');
    }
    name.textContent = current?.textContent ?? 'On this page';
  };
  const observer = new IntersectionObserver(() => {
    let last = -Infinity;
    let current: HTMLAnchorElement | undefined;
    for (const [place, link] of places) {
      const { top } = place.getBoundingClientRect();
      if (top > innerHeight * READING_LINE + 1 || top <= last) continue;
      last = top;
      current = link;
    }
    show(current);
  }, { rootMargin: '-30% 0px -69%' });
  for (const place of places.keys()) observer.observe(place);
  show();
}

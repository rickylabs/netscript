/** Marks the section that is read in every list of sections, and names it on the buttons that open one. */

/** The distance from the top of the window to the line that a heading has to pass. */
const LINE = 24;

export function followSections(): void {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('.docs-sections a')];
  const article = document.querySelector('article');
  if (!links.length || !article) return;
  const header = document.querySelector<HTMLElement>('.docs-bar')!;
  const labels = document.querySelectorAll<HTMLElement>('[data-current-section]');
  const ids = [...new Set(links.map(({ hash }) => decodeURIComponent(hash.slice(1))))];
  const headings = ids.map((id) => document.getElementById(id)).filter((node) => node !== null);
  const passed = new Set<Element>();
  let current = '';

  function show(id: string): void {
    if (id === current) return;
    current = id;
    let name = '';
    for (const link of links) {
      const isCurrent = decodeURIComponent(link.hash.slice(1)) === id;
      if (isCurrent) {
        link.setAttribute('aria-current', 'location');
        name = link.textContent;
        // The list of a long page follows the text. The page itself never moves.
        const list = link.closest<HTMLElement>('.docs-sections');
        if (list && list.scrollHeight > list.clientHeight) {
          list.scrollTo({ top: link.offsetTop - list.clientHeight / 2 });
        }
      } else link.removeAttribute('aria-current');
    }
    for (const label of labels) label.textContent = name || 'On this page';
    // The header of a phone shows the section once the title of the page has left.
    header.toggleAttribute('data-reading', name !== '');
  }

  let observer: IntersectionObserver | undefined;
  function observe(): void {
    observer?.disconnect();
    const top = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) + LINE;
    // The observed area starts at the line and has no end, so a heading that starts above it has passed.
    observer = new IntersectionObserver((entries) => {
      for (const { target, boundingClientRect: box } of entries) {
        if (box.height && box.top < top) passed.add(target);
        else passed.delete(target);
      }
      show(headings.findLast((heading) => passed.has(heading))?.id ?? '');
    }, { rootMargin: `-${top}px 0px 9999999px 0px`, threshold: [0, 1] });
    for (const heading of headings) observer.observe(heading);
  }
  observe();
  // The space for the header changes with the width of the window.
  matchMedia('(max-width: 1239px)').addEventListener('change', observe);
  matchMedia('(max-width: 1139px)').addEventListener('change', observe);

  // A short last section can end before its heading reaches the line.
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element &&
      event.target.closest<HTMLAnchorElement>('.docs-sections a');
    if (link) {
      addEventListener('scrollend', () => show(decodeURIComponent(link.hash.slice(1))), {
        once: true,
      });
    }
  });
}

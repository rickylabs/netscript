/** Marks the section that the reader sees in each list of the sections. */

const headings = [...document.querySelectorAll<HTMLElement>('.docs-article h2[id]')];
const links = [...document.querySelectorAll<HTMLAnchorElement>('.docs-section-links a')];

function markSection(): void {
  // A heading in the upper third has the reader's attention, also when its section is short.
  const passed = headings.filter((heading) =>
    heading.getBoundingClientRect().top < innerHeight / 3
  );
  const atEnd = scrollY > 0 && scrollY + innerHeight >= document.body.scrollHeight - 1;
  const current = (atEnd ? headings : passed).at(-1) ?? headings[0];
  for (const link of links) {
    if (decodeURIComponent(link.hash.slice(1)) === current.id) {
      link.setAttribute('aria-current', 'location');
    } else link.removeAttribute('aria-current');
  }
}

if (headings.length > 0) {
  let waiting = false;
  addEventListener('scroll', () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      markSection();
    });
  }, { passive: true });
  markSection();
}

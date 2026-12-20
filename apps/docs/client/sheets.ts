/** Opens the sheets of a phone. Without this script, their links lead to the same content. */

for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-sheet]')) {
  const sheet = document.getElementById(link.dataset.sheet ?? '');
  if (sheet instanceof HTMLDialogElement) connect(link, sheet);
}

function connect(link: HTMLAnchorElement, sheet: HTMLDialogElement): void {
  let section: HTMLElement | null = null;
  link.setAttribute('aria-haspopup', 'dialog');
  link.setAttribute('aria-expanded', 'false');

  link.addEventListener('click', (event) => {
    event.preventDefault();
    sheet.showModal();
    link.setAttribute('aria-expanded', 'true');
  });

  sheet.addEventListener('click', ({ target, clientY }) => {
    const outside = target === sheet && clientY < sheet.getBoundingClientRect().top;
    const followed = target instanceof Element ? target.closest('a') : null;
    if (followed?.getAttribute('href')?.startsWith('#')) {
      section = document.getElementById(decodeURIComponent(followed.hash.slice(1)));
    }
    if (
      outside || section || (target instanceof Element && target.closest('[data-part="close"]'))
    ) {
      sheet.close();
    }
  });

  // The browser gives the focus back to the link. After a choice, the reader goes on in the section.
  sheet.addEventListener('close', () => {
    link.setAttribute('aria-expanded', 'false');
    section?.focus({ preventScroll: true });
    section = null;
  });

  // The link has no width on a wide screen. An open sheet would then cover the page for no reason.
  new ResizeObserver(() => {
    if (link.offsetWidth === 0) sheet.close();
  }).observe(link);
}

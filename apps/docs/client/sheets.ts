/** Opens the sheets of a phone. Without this script, their links lead to the same content. */

for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-sheet]')) {
  const sheet = document.getElementById(link.dataset.sheet ?? '');
  if (sheet instanceof HTMLDialogElement) connect(link, sheet);
}

function connect(link: HTMLAnchorElement, sheet: HTMLDialogElement): void {
  link.setAttribute('aria-haspopup', 'dialog');
  link.setAttribute('aria-expanded', 'false');

  link.addEventListener('click', (event) => {
    event.preventDefault();
    sheet.showModal();
    link.setAttribute('aria-expanded', 'true');
  });

  // The browser gives the focus back to the link. After a choice, it then moves to the section.
  sheet.addEventListener('click', ({ target, clientY }) => {
    const outside = target === sheet && clientY < sheet.getBoundingClientRect().top;
    const closes = target instanceof Element && target.closest('a[href^="#"], [data-part="close"]');
    if (outside || closes) sheet.close();
  });
  sheet.addEventListener('close', () => link.setAttribute('aria-expanded', 'false'));

  // The link has no width on a wide screen. An open sheet would then cover the page for no reason.
  new ResizeObserver(() => {
    if (link.offsetWidth === 0) sheet.close();
  }).observe(link);
}

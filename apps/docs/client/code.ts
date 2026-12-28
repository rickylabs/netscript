/** Prepare the code, the tabs and the paths of an article for the static UI enhancement. */
export function prepareExamples(): void {
  for (const block of document.querySelectorAll<HTMLElement>('.ns-code-block,.ns-file-path')) {
    block.classList.add('ns-code');
    const wrap = block.querySelector<HTMLButtonElement>('[data-code-wrap]');
    wrap?.addEventListener('click', () => {
      const wrapped = !block.dataset.wrapped;
      if (wrapped) block.dataset.wrapped = 'true';
      else delete block.dataset.wrapped;
      wrap.setAttribute('aria-pressed', String(wrapped));
    });
    const button = block.querySelector<HTMLButtonElement>('[data-code-copy],[data-copy-path]');
    if (!button) continue;
    button.classList.add('ns-code__copy');
    button.dataset.clipboard = block.querySelector('pre code,.ns-file-path__value')?.textContent ??
      '';
    const status = document.createElement('span');
    status.className = 'ns-code__status docs-sr';
    status.setAttribute('role', 'status');
    button.after(status);
  }
  for (const group of document.querySelectorAll<HTMLElement>('.ns-tabbed [role=tablist]')) {
    group.dataset.orientation = 'horizontal';
    group.addEventListener('focusin', (e) => {
      if (e.target instanceof HTMLElement && e.target.matches('[role=tab]:focus-visible')) {
        e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
    for (const tab of group.querySelectorAll('[role=tab]')) {
      document.getElementById(tab.getAttribute('aria-controls')!)!.hidden =
        tab.getAttribute('aria-selected') !== 'true';
    }
  }
}

const card = document.createElement('div');
card.className = 'docs-type';
card.id = 'docs-type';
card.setAttribute('role', 'tooltip');
card.popover = 'manual';
document.body.append(card);
let named: HTMLElement | undefined;

function hideType(): void {
  if (!named) return;
  card.hidePopover();
  named.removeAttribute('aria-describedby');
  named = undefined;
}

/** Show the type of a name below it, or above it when there is no room. */
export function showType(content: string, anchor: HTMLElement): void {
  if (anchor !== named) hideType();
  named = anchor;
  anchor.setAttribute('aria-describedby', card.id);
  card.innerHTML = content;
  card.dataset.scheme = document.documentElement.dataset.scheme === 'dark' ? 'light' : 'dark';
  card.showPopover();
  const { left, top, bottom } = anchor.getBoundingClientRect();
  card.style.left = Math.max(16, Math.min(innerWidth - card.offsetWidth - 16, left)) + 'px';
  card.style.top =
    (innerHeight - bottom > card.offsetHeight + 12
      ? bottom + 6
      : Math.max(8, top - card.offsetHeight - 6)) + 'px';
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hideType();
});
for (const event of ['pointerdown', 'focusin', 'pointerover']) {
  document.addEventListener(event, (e) => {
    if (e.target instanceof Element && !e.target.closest('[data-type-card],.docs-type')) hideType();
  });
}
addEventListener('scroll', (e) => {
  if (e.target !== card) hideType();
}, true);

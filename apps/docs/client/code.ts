/** Map Lume's visible code and tab panels onto the static UI enhancement hooks. */
export function prepareExamples(): void {
  for (
    const block of document.querySelectorAll<HTMLElement>('.ns-code-block,.ns-tabbed,.ns-file-path')
  ) {
    const group = block.querySelector<HTMLElement>('[role=tablist]');
    if (group) {
      group.dataset.orientation = 'horizontal';
      group.addEventListener('focusin', (e) => {
        if (e.target instanceof HTMLElement && e.target.matches('[role=tab]:focus-visible')) {
          e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      });
      for (const panel of block.querySelectorAll<HTMLElement>('[role=tabpanel]')) {
        const tab = document.getElementById(panel.getAttribute('aria-labelledby')!);
        panel.hidden = tab?.getAttribute('aria-selected') !== 'true';
        panel.dataset.clipboard = panel.querySelector('pre code')?.textContent ?? '';
        panel.dataset.language = tab?.dataset.codeLanguage ?? '';
      }
      block.querySelector('[data-tab-language]')?.classList.add('ns-code__lang');
    }
    block.classList.add('ns-code');
    const button = block.querySelector<HTMLButtonElement>('[data-code-copy],.ns-file-path button');
    if (!button) continue;
    button.classList.add('ns-code__copy');
    button.dataset.clipboard = block.querySelector('pre code,.ns-file-path__value')?.textContent ??
      '';
    const status = document.createElement('span');
    status.className = 'ns-code__status docs-sr';
    status.setAttribute('role', 'status');
    button.after(status);
  }
}
const card = document.createElement('div');
card.className = 'docs-type';
card.setAttribute('role', 'tooltip');
card.popover = 'manual';
document.body.append(card);
export function showType(id: string, anchor: HTMLElement): void {
  card.textContent = id;
  const rect = anchor.getBoundingClientRect();
  card.style.left = Math.max(8, Math.min(innerWidth - 376, rect.left)) + 'px';
  card.showPopover();
  card.style.top =
    (innerHeight - rect.bottom > card.offsetHeight + 12
      ? rect.bottom + 6
      : Math.max(8, rect.top - card.offsetHeight - 6)) + 'px';
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') card.hidePopover();
});
for (const event of ['pointerdown', 'focusin', 'pointerover']) {
  document.addEventListener(event, (e) => {
    if (e.target instanceof Element && !e.target.closest('[data-type-card],.docs-type')) {
      card.hidePopover();
    }
  });
}
addEventListener('scroll', () => card.hidePopover(), true);

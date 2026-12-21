/** Keep one copy of the content so form values and child event handlers survive opening. */
export function enhanceDisclosure(details: HTMLDetailsElement, signal: AbortSignal): void {
  const summary = details.querySelector('summary');
  const body = details.querySelector(':scope > div');
  if (!summary || !body || !globalThis.HTMLDialogElement?.prototype.showModal) return;
  const dialog = document.createElement('dialog');
  const scope = details.dataset.nsDisclosure!;
  dialog.dataset.scope = scope;
  dialog.dataset.part = 'content';
  dialog.dataset.state = 'closed';
  if (details.dataset.side) dialog.dataset.side = details.dataset.side;
  dialog.setAttribute('aria-label', summary.textContent!);
  const close = document.createElement('button');
  close.type = 'button';
  close.dataset.scope = scope;
  close.dataset.part = 'close';
  close.textContent = details.dataset.closeLabel!;
  dialog.append(close);
  details.after(dialog);
  summary.setAttribute('aria-haspopup', 'dialog');
  const restore = () => {
    if (dialog.open || !dialog.contains(body)) return;
    dialog.dataset.state = 'closed';
    details.append(body);
    summary.focus();
  };
  summary.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    details.open = false;
    dialog.append(body);
    dialog.dataset.state = 'open';
    dialog.showModal();
  }, { signal });
  close.addEventListener('click', () => dialog.close(), { signal });
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom
    ) dialog.close();
  }, { signal });
  dialog.addEventListener('close', restore, { signal });
  signal.addEventListener('abort', () => {
    dialog.close();
    restore();
    summary.removeAttribute('aria-haspopup');
    dialog.remove();
  }, { once: true });
}

/** A page behind a link with a preview opens in the window, and not inside of the example's frame. */
export function leaveFrame(): void {
  if (parent === window) return;
  document.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>(
      '[data-link-preview] a, .ns-link-preview a',
    );
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    parent.location.assign(link.href);
  });
}

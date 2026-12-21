const load = () => import('./search.tsx');
function openSearch() {
  load().then(({ open }) => open()).catch(() => {
    const message = document.createElement('p');
    message.setAttribute('role', 'alert');
    message.textContent = 'Search could not load. Reload the page to try again.';
    document.querySelector('main')?.prepend(message);
  });
}
for (const button of document.querySelectorAll('.docs-search')) {
  button.addEventListener('focus', load);
  button.addEventListener('click', openSearch);
  const key = button.querySelector('kbd');
  if (key) {
    key.textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
  }
}
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing || event.altKey) return;
  const target = event.target instanceof Element ? event.target : null;
  const editable = Boolean(
    target?.closest('input,textarea,select') ||
      (target instanceof HTMLElement && target.isContentEditable),
  );
  if (
    ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') ||
    (event.key === '/' && !event.ctrlKey && !event.metaKey && !editable)
  ) {
    event.preventDefault();
    openSearch();
  }
});

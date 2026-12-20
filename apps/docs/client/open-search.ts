const load = () => import('./search.ts');
function openSearch() {
  load().then(({ open }) => open()).catch(() => location.hash = 'site-links');
}
for (const button of document.querySelectorAll('.docs-search')) {
  button.addEventListener('focus', load);
  button.addEventListener('click', openSearch);
  button.querySelector('kbd')!.textContent = /Mac|iPhone|iPad/.test(navigator.platform)
    ? '⌘ K'
    : 'Ctrl K';
}
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing || event.altKey) return;
  if (
    ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') ||
    (event.key === '/' && !event.ctrlKey && !event.metaKey &&
      !(event.target as Element).closest('input,textarea,select,[contenteditable]'))
  ) {
    event.preventDefault();
    openSearch();
  }
});

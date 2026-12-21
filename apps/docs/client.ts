import './client/theme.ts';
import './client/open-search.ts';
document.documentElement.classList.add('enhanced');
// Distinguish the document from the main landmark in a live component frame.
if (document.querySelector('article iframe')) {
  document.querySelector('main')?.setAttribute('aria-label', 'Documentation');
}
async function enhance(): Promise<void> {
  const { enhanceStaticUi } = await import('@netscript/fresh-ui/interactive');
  if (document.querySelector('.ns-code-block,.ns-tabbed,.ns-file-path')) {
    const { prepareExamples, showType } = await import('./client/code.ts');
    prepareExamples();
    enhanceStaticUi(document, { onTypeCard: showType });
  } else enhanceStaticUi(document);
}
// Wide tools need only the native menu until they reach a narrow viewport.
const small = matchMedia('(max-width:1100px)');
if (!document.querySelector('[data-benchmarks],[data-builder]') || small.matches) void enhance();
else small.addEventListener('change', enhance, { once: true });
document.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('a')) {
    event.target.closest('dialog')?.close();
  }
});

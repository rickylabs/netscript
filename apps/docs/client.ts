import { enhanceDisclosure } from '../../packages/fresh-ui/src/runtime/dialog/enhance-disclosure.ts';
import './client/theme.ts';
import './client/open-search.ts';
import { enhanceChannels } from './client/channels.ts';

enhanceChannels();

document.documentElement.classList.add('enhanced');
// Distinguish the document from the main landmark in a live component frame.
if (document.querySelector('article iframe')) {
  document.querySelector('main')?.setAttribute('aria-label', 'Documentation');
}

/** Add a framed title bar and square close icon button to enhanced bottom sheets. */
function frameSheet(dialog: HTMLDialogElement): void {
  if (dialog.querySelector('.docs-sheet-head')) return;
  const close = dialog.querySelector<HTMLButtonElement>(':scope > button[data-part=close]');
  if (!close) return;
  const svgNs = 'http://www.w3.org/2000/svg';
  const head = document.createElement('div');
  head.className = 'docs-sheet-head';
  const title = document.createElement('span');
  title.textContent = dialog.getAttribute('aria-label') ?? '';
  const label = close.textContent?.trim() || 'Close';
  close.setAttribute('aria-label', label);
  close.title = label;
  close.classList.add('docs-icon-button');
  const icon = document.createElementNS(svgNs, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('width', '16');
  icon.setAttribute('height', '16');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('stroke-width', '2');
  icon.setAttribute('stroke-linecap', 'butt');
  icon.setAttribute('stroke-linejoin', 'miter');
  const path = document.createElementNS(svgNs, 'path');
  path.setAttribute('d', 'M5 5l14 14M19 5L5 19');
  icon.append(path);
  close.replaceChildren(icon);
  head.append(title, close);
  dialog.prepend(head);
}

// Wire shell sheets synchronously so mobile menus and TOC never race initial clicks on live CDNs.
const sheetSignal = new AbortController().signal;
for (
  const disclosure of document.querySelectorAll<HTMLDetailsElement>(
    '.docs-mobile > details[data-ns-disclosure], .docs-mobile-toc > details[data-ns-disclosure]',
  )
) {
  enhanceDisclosure(disclosure, sheetSignal);
  const next = disclosure.nextElementSibling;
  if (next instanceof HTMLDialogElement && next.dataset.scope === 'sheet') frameSheet(next);
}

const landing = document.querySelector<HTMLElement>('[data-landing]');
if (landing) {
  void import('./landing/client/main.ts').then(({ startLanding }) => startLanding(landing));
}

async function enhanceArticle(): Promise<void> {
  const article = document.querySelector('article');
  if (!article) return;
  const needsCode = Boolean(article.querySelector('.ns-code-block,.ns-tabbed,.ns-file-path'));
  const needsUi = needsCode ||
    Boolean(article.querySelector('details[data-ns-disclosure],[role="tablist"],.ns-code'));
  if (!needsUi) return;
  const { enhanceStaticUi } = await import('@netscript/fresh-ui/interactive');
  if (needsCode) {
    const { prepareExamples, showType } = await import('./client/code.ts');
    prepareExamples();
    enhanceStaticUi(article, { onTypeCard: showType });
  } else enhanceStaticUi(article);
}

void enhanceArticle();
if (document.querySelector('.ns-diagram')) {
  void import('./client/figures/open.ts').then(({ enhanceFigures }) => enhanceFigures());
}

document.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('a')) {
    event.target.closest('dialog')?.close();
  }
});

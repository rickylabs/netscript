import { enhanceDisclosure } from '../../packages/fresh-ui/src/runtime/dialog/enhance-disclosure.ts';
import './client/theme.ts';
import './client/open-search.ts';
import { enhanceChannels } from './client/channels.ts';
import { followSections } from './client/sections.ts';

enhanceChannels();

document.documentElement.classList.add('enhanced');
// Distinguish the document from the main landmark in a live component frame.
if (document.querySelector('article iframe')) {
  document.querySelector('main')?.setAttribute('aria-label', 'Documentation');
}

// No page waits for the styles of what opens over it. The sheets show when these are here.
const frame = document.querySelector<HTMLElement>('.docs-bar') &&
  document.querySelector<HTMLElement>('[data-base]');
if (frame) {
  const styles = document.createElement('link');
  styles.rel = 'stylesheet';
  styles.href = frame.dataset.base + 'docs-ui/menus.css';
  styles.onload = styles.onerror = () => document.documentElement.dataset.menus = '';
  document.head.append(styles);
}

const CLOSE_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M6 6L18 18M18 6L6 18"/></svg>';

/** Give an enhanced sheet its title and a round button that closes it. */
function frameSheet(dialog: HTMLDialogElement): void {
  const close = dialog.querySelector<HTMLButtonElement>(':scope > button[data-part=close]');
  if (!close) return;
  const head = document.createElement('div');
  head.className = 'docs-sheet-head';
  const title = document.createElement('span');
  title.textContent = dialog.getAttribute('aria-label') ?? '';
  const label = close.textContent?.trim() || 'Close';
  close.setAttribute('aria-label', label);
  close.title = label;
  close.className = 'docs-round';
  close.innerHTML = CLOSE_ICON;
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
  if (!(next instanceof HTMLDialogElement) || next.dataset.scope !== 'sheet') continue;
  frameSheet(next);
  // A long list opens at the current page or section.
  disclosure.querySelector('summary')?.addEventListener('click', () => {
    next.querySelector(':is(.docs-menu__tree, .docs-sections) [aria-current]')
      ?.scrollIntoView({ block: 'center' });
  });
}

// On a phone, the row before the first section and the name in the header open the same sheet.
const sections = document.querySelector<HTMLElement>('.docs-mobile-toc');
for (const opener of document.querySelectorAll<HTMLElement>('[data-open-sections]')) {
  opener.setAttribute('aria-haspopup', 'dialog');
  opener.addEventListener('click', () => {
    sections?.querySelector<HTMLElement>('summary')?.click();
    sections?.querySelector('dialog')?.addEventListener(
      'close',
      () => opener.focus({ preventScroll: true }),
      {
        once: true,
      },
    );
  });
}
followSections();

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

// A link closes the sheet it stands in. A sheet gives the focus back to its button, and that would
// stop the jump to the chosen section, so the section takes the focus instead. A link whose press
// has its own answer, like a name in the system view, leaves the dialog open.
document.addEventListener('click', (event) => {
  const link = event.target instanceof Element && event.target.closest('a');
  const dialog = link && link.closest('dialog');
  if (!dialog || event.defaultPrevented) return;
  const section = link.pathname === location.pathname &&
    document.getElementById(decodeURIComponent(link.hash.slice(1)));
  if (section) {
    dialog.addEventListener('close', () => {
      section.tabIndex = -1;
      section.focus({ preventScroll: true });
      section.scrollIntoView();
    }, { once: true });
  }
  dialog.close();
});

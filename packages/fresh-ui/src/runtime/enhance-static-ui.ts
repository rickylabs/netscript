import { enhanceDisclosure } from './dialog/enhance-disclosure.ts';
import { getNextTabsIndex } from './tabs/tabs.utils.ts';

/** The application supplies the content and placement of type cards. */
export interface StaticUiOptions {
  /** A pointer, keyboard focus or tap requested information about a token. */
  onTypeCard?: (id: string, anchor: HTMLElement, event: Event) => void;
}

/** Enhance a server-rendered subtree outside hydrated islands. Call the return value before replacement. */
export function enhanceStaticUi(root: ParentNode, options: StaticUiOptions = {}): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  for (
    const disclosure of root.querySelectorAll<HTMLDetailsElement>('details[data-ns-disclosure]')
  ) {
    enhanceDisclosure(disclosure, signal);
  }
  for (const list of root.querySelectorAll<HTMLElement>('[role="tablist"][data-orientation]')) {
    enhanceTabs(list, signal);
  }
  for (const block of root.querySelectorAll<HTMLElement>('.ns-code')) enhanceCopy(block, signal);
  if (options.onTypeCard) {
    for (const anchor of root.querySelectorAll<HTMLElement>('.ns-code [data-type-card]')) {
      const show = (event: Event) => options.onTypeCard?.(anchor.dataset.typeCard!, anchor, event);
      anchor.addEventListener('pointerenter', (event) => {
        if (event.pointerType !== 'touch') show(event);
      }, { signal });
      anchor.addEventListener('focus', show, { signal });
      anchor.addEventListener('click', show, { signal });
      anchor.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          show(event);
        }
      }, { signal });
    }
  }
  return () => controller.abort();
}

function enhanceTabs(list: HTMLElement, signal: AbortSignal): void {
  const tabs = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]:enabled')];
  const select = (next: HTMLButtonElement) => {
    for (const tab of tabs) {
      const selected = tab === next;
      const panel = list.ownerDocument.getElementById(tab.getAttribute('aria-controls')!);
      if (!panel) continue;
      tab.setAttribute('aria-selected', String(selected));
      panel.hidden = !selected;
      for (const element of [tab, panel]) {
        element.tabIndex = selected ? 0 : -1;
        element.dataset.selected = String(selected);
        element.dataset.state = selected ? 'active' : 'inactive';
      }
      const block = list.closest<HTMLElement>('.ns-code');
      if (!selected || !block) continue;
      const button = block.querySelector<HTMLElement>('.ns-code__copy');
      if (button) {
        button.dataset.clipboard = panel.dataset.clipboard ?? '';
        button.dispatchEvent(new Event('reset'));
      }
      const lang = block.querySelector('.ns-code__lang');
      if (lang instanceof HTMLElement) {
        lang.hidden = !panel.dataset.language;
        lang.textContent = panel.dataset.language ?? '';
      }
    }
    next.focus();
  };
  for (const tab of tabs) {
    tab.addEventListener('click', () => select(tab), { signal });
    tab.addEventListener('keydown', (event) => {
      const vertical = list.dataset.orientation === 'vertical';
      const arrows = vertical ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
      if (!['Home', 'End', ...arrows].includes(event.key)) return;
      event.preventDefault();
      const index = getNextTabsIndex(
        event.key,
        tabs.indexOf(tab),
        tabs.length,
        vertical ? 'vertical' : 'horizontal',
        list.dataset.loop !== 'false',
        getComputedStyle(list).direction === 'rtl' ? 'rtl' : 'ltr',
      );
      if (list.dataset.activationMode === 'manual') tabs[index].focus();
      else select(tabs[index]);
    }, { signal });
  }
}

function enhanceCopy(block: HTMLElement, signal: AbortSignal): void {
  const button = block.querySelector<HTMLButtonElement>('.ns-code__copy');
  const status = block.querySelector<HTMLElement>('.ns-code__status');
  if (!button || !status) return;
  let request = 0;
  const icon = [...button.childNodes];
  const reset = () => {
    request++;
    button.replaceChildren(...icon);
    button.dataset.state = block.dataset.state = 'rest';
    button.title = 'Copy code';
    status.textContent = '';
  };
  button.addEventListener('reset', reset, { signal });
  button.addEventListener('click', async () => {
    reset();
    const current = request;
    try {
      await navigator.clipboard.writeText(button.dataset.clipboard ?? '');
      if (signal.aborted || current !== request) return;
      button.dataset.state = block.dataset.state = 'copied';
      button.title = 'Copied';
      button.replaceChildren(createCheckIcon(button.ownerDocument));
      status.textContent = 'Copied code.';
    } catch {
      if (!signal.aborted && current === request) {
        status.textContent = 'Select the text to copy it manually.';
      }
    }
  }, { signal });
}

function createCheckIcon(doc: Document): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', 'var(--ns-icon-stroke-width, 1.75)');
  svg.setAttribute('stroke-linecap', 'square');
  svg.setAttribute('stroke-linejoin', 'miter');
  const path = doc.createElementNS(ns, 'path');
  path.setAttribute('d', 'M3 8.5l3.2 3.2L13 4.8');
  svg.appendChild(path);
  return svg;
}

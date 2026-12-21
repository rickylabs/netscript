import { example } from './form-examples.ts';

/** A miniature is a copy of the live example. An empty frame keeps the preset, radio names,
 * ids and focus targets out of the documentation page. Only the open row needs these frames.
 */
async function picture(
  input: HTMLInputElement,
  source: HTMLElement,
): Promise<void> {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.inert = true;
  frame.title = input.value;
  const large = ['dialogs', 'choices', 'dates', 'menus', 'empty'].includes(input.name);
  frame.style.cssText =
    'display:block;width:100%;min-width:0;border:0;pointer-events:none;visibility:hidden';
  frame.height = large ? '104' : '64';
  if (large) {
    input.closest<HTMLElement>('.ns-options--forms')!.style.gridTemplateColumns =
      'repeat(2, minmax(0, 1fr))';
  }
  input.after(frame);
  const doc = frame.contentDocument!;
  const root = doc.documentElement;
  Object.assign(root.dataset, source.ownerDocument.documentElement.dataset);
  root.setAttribute('data-form-' + input.name, input.value);
  const stage = doc.createElement('div');
  const sample = doc.importNode(source, true);
  if (input.name === 'buttons') sample.dataset.shortcut = 'S';
  if (input.name === 'menus') {
    stage.className = 'shop-still-menu';
    sample.querySelector('.ns-menu-items__item')?.setAttribute('aria-selected', 'true');
  }
  if (input.name === 'dialogs') {
    stage.className = 'shop-stage';
    sample.style.inlineSize = '100%';
    sample.style.maxBlockSize = 'none';
    sample.style.maxInlineSize = 'none';
  }
  // A checked control shows the mark. Its text is already on the live screen.
  if (input.name === 'checks' || input.name === 'switches') {
    sample.querySelector('input')!.checked = true;
    sample.querySelector('.ns-choice__body')?.remove();
  }
  // Keep relative font URLs anchored to their own stylesheet. Linked sheets are shared
  // with the preview, while the inline sheet carries the reader's custom colors and sizes.
  const ready = Array.from(source.ownerDocument.styleSheets, (sheet) => {
    if (!sheet.href) {
      if (sheet.ownerNode) doc.head.append(sheet.ownerNode.cloneNode(true));
      return;
    }
    return new Promise<void>((resolve) => {
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = sheet.href!;
      link.onload = link.onerror = () => resolve();
      doc.head.append(link);
    });
  });
  stage.append(sample);
  doc.body.append(stage);
  root.style.overflow = 'hidden';
  doc.body.style.cssText = 'margin:0;padding:0';
  stage.style.cssText =
    'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);transform-origin:0 0;width:max-content';
  // Give responsive examples the same room they have on the Components screen.
  if (
    ['fields', 'choices', 'tabs', 'menus', 'dialogs', 'messages', 'steps', 'dates', 'empty']
      .includes(input.name)
  ) {
    stage.style.width = source.clientWidth + 'px';
  }
  if (input.name === 'fields' || input.name === 'menus') stage.style.width = '214px';
  if (input.name === 'meters') stage.style.width = '86px';
  const fit = () => {
    // The row may have closed while its styles or fonts were loading.
    if (
      frame.clientWidth <= 12 || frame.clientHeight <= 12 || !stage.scrollWidth ||
      !stage.scrollHeight
    ) return;
    stage.style.scale = String(Math.min(
      1,
      (frame.clientWidth - 12) / stage.scrollWidth,
      (frame.clientHeight - 12) / stage.scrollHeight,
    ));
  };
  await Promise.all(ready);
  if (!frame.isConnected) return;
  fit();
  frame.style.visibility = '';
  frame.contentWindow!.addEventListener('resize', fit);
  await doc.fonts.ready;
  if (frame.isConnected) fit();
}

export function samples(root: HTMLElement, frame: HTMLIFrameElement, name?: string): void {
  const page = frame.contentDocument;
  if (!page || !name) return;
  const source = example(page, name);
  if (!source) return;
  const row = root.querySelector(
    '[data-group="components"][open] [data-pick="' + name + '"][open]',
  );
  if (!row) return;
  for (const old of root.querySelectorAll('.ns-options--forms iframe')) old.remove();
  for (const control of row.querySelectorAll<HTMLInputElement>('input[type="radio"]')) {
    void picture(control, source);
  }
}

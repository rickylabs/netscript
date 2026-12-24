/** The previews of the links to the documentation, with the colours and the edges of this page. */
import { type PreviewOptions, startPreviews } from '@registry/lib/link-preview/preview.ts';
import { onScheme } from '../../../client/theme.ts';
import { readText } from '../files.ts';
import { readSection } from './section.ts';

/** The header stays over the top of the window. */
const HEADER = 72;

export async function showPreviews(): Promise<void> {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(await readText('link-preview.css'));
  document.adoptedStyleSheets.push(sheet);
  // The listener hears of the scheme that is here already, and that is before the first preview.
  let close = () => {};
  onScheme(() => close());
  ({ close } = startPreviews({ read: readSection, areaOf, dress }));
}

/** A preview stays on the ground of its chapter. On the next one it could be hard to see. */
const areaOf: PreviewOptions['areaOf'] = (text) => {
  const chapter = text.closest('.band, section')!.getBoundingClientRect();
  return {
    left: -Infinity,
    top: Math.max(HEADER, chapter.top),
    right: text.closest('.wrap')!.getBoundingClientRect().right,
    bottom: chapter.bottom,
  };
};

/** The preview has the colour of the text, and its own text has the other scheme. */
const dress: PreviewOptions['dress'] = (preview, link) => {
  const style = getComputedStyle(link);
  const isLight = Number(style.color.match(/\d+/)?.[0]) > 128;
  const box = preview.querySelector('a')!;
  box.classList.toggle('paper', isLight);
  box.classList.toggle('night', !isLight);
  preview.style.setProperty('--ns-link-preview-fill', style.color);
  preview.style.setProperty('--ns-link-preview-ground', style.getPropertyValue('--canvas'));
};

/** The previews of the links to the documentation, with the look of this page. */
import { startPreviews } from '@registry/lib/link-preview/preview.ts';
import { onScheme } from '../../../client/theme.ts';
import { readText } from '../files.ts';
import { Bubble } from './bubble.ts';
import { readSection } from './section.ts';

export async function showPreviews(): Promise<void> {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(await readText('link-preview.css'));
  document.adoptedStyleSheets.push(sheet);
  // The listener hears of the scheme that is here already, and that is before the first preview.
  let close = () => {};
  onScheme(() => close());
  ({ close } = startPreviews((frame) => new Bubble(frame), { read: readSection }));
}

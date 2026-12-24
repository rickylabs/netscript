/** Gets the previews of the links to the documentation when the reader comes near the first one. */
import { twice } from './files.ts';

type Connection = { readonly connection?: { readonly saveData?: boolean } };

export function connectDocsLinks(): void {
  // A preview asks for pages that the reader may never open.
  if ((navigator as Connection).connection?.saveData) return;

  const stop = new AbortController();
  const load = () => {
    stop.abort();
    // Without the previews the links still work.
    twice(() => import('./link-preview/preview.ts'))
      .then(({ startPreviews }) => startPreviews())
      .catch((error) => console.warn(error));
  };
  addEventListener('pointerover', ({ target, pointerType }) => {
    // A finger cannot point without a press, and a press opens the page.
    if (pointerType === 'touch' || !(target instanceof Element)) return;
    if (target.closest('p')?.querySelector('a.docs')) load();
  }, stop);
  addEventListener('focusin', ({ target }) => {
    if (target instanceof Element && target.matches('a.docs:focus-visible')) load();
  }, stop);
}

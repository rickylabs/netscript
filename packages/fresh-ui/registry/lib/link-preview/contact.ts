/** Waits until somebody comes near a link with a preview. Until then the page has only this file. */
import { hasPreviewNear, previewedLink } from './links.ts';

type Connection = { readonly connection?: { readonly saveData?: boolean } };

/** Call `start` once, at the first contact. The answer ends the wait. */
export function onFirstContact(start: () => void): () => void {
  const waiting = new AbortController();
  const stop = () => waiting.abort();
  // A preview asks for pages that the reader may never open.
  const savesData = (navigator as Connection).connection?.saveData ||
    matchMedia('(prefers-reduced-data: reduce)').matches;
  if (savesData) return stop;

  const begin = () => {
    stop();
    start();
  };
  addEventListener('pointerover', ({ target, pointerType }) => {
    // A finger cannot point without a press, and a press opens the page.
    if (pointerType !== 'touch' && hasPreviewNear(target)) begin();
  }, waiting);
  addEventListener('focusin', ({ target }) => {
    if (previewedLink(target)?.matches(':focus-visible')) begin();
  }, waiting);
  return stop;
}

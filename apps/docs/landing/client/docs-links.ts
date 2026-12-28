/** Gets the previews of the links to the documentation when the reader comes near the first one. */
import { onFirstContact } from '@registry/lib/link-preview/contact.ts';
import { twice } from './files.ts';

export function connectDocsLinks(): void {
  onFirstContact(() => {
    // Without the previews the links still work.
    twice(() => import('./link-preview/previews.ts'))
      .then(({ showPreviews }) => showPreviews())
      .catch((error) => console.warn(error));
  });
}

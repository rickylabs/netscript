import { useEffect, useRef } from 'preact/hooks';
import { onFirstContact } from '../lib/link-preview/contact.ts';
import type { Previews } from '../lib/link-preview/preview.ts';
import type { ReadSection } from '../lib/link-preview/read.ts';

/** Props for the previews of links. */
export interface LinkPreviewProps {
  /**
   * Reads what a preview shows from the page behind its link. The usual reader shows the section
   * behind the hash, or the start of the page. A page passes its own reader from its own island.
   */
  read?: ReadSection;
}

/**
 * Shows previews for the links in every part of the page with `data-link-preview`. One element is
 * enough for all pages of a layout.
 */
export default function LinkPreview({ read }: LinkPreviewProps): null {
  // A reader that is written in place is another function each time its island renders.
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    let previews: Previews | undefined;
    let isOver = false;
    let stopWaiting = () => {};
    const wait = () => {
      stopWaiting = onFirstContact(async () => {
        try {
          const { startPreviews } = await import('../lib/link-preview/preview.ts');
          if (!isOver) {
            previews = startPreviews({
              get read() {
                return reader.current;
              },
            });
          }
        } catch {
          // Without the previews the links still work. The next contact tries again.
          if (!isOver) wait();
        }
      });
    };
    wait();
    return () => {
      isOver = true;
      stopWaiting();
      previews?.stop();
    };
  }, []);
  return null;
}

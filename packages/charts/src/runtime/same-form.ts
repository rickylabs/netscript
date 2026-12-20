import type { RefObject } from 'preact';
import { useEffect } from 'preact/hooks';
import { DEVELOPMENT, warnInDevelopment } from './environment.ts';

/**
 * Warn when an island chose another form than the server. Hydration keeps the attributes of the
 * server, so the marks of one form would get the styles of the other one.
 */
export function useSameForm(
  root: RefObject<HTMLElement | null>,
  title: string,
  form: string | undefined,
): void {
  useEffect(() => {
    const { current } = root;
    if (!current || !form) return;
    if (DEVELOPMENT && current.dataset.form !== form) {
      warnInDevelopment(
        title,
        `The server drew the form "${current.dataset.form}", and the browser "${form}". Put ` +
          '<ChartProvider> around every page and <ChartScope> around a deferred part, or set the ' +
          'property form of this chart.',
      );
    }
    // The figure keeps working: from here on, it has the form of the browser.
    current.dataset.form = form;
  }, []);
}

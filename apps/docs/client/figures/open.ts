/** A figure opens in the full screen. Without script its link leads to the drawing. */
const loadViewer = () => import('./viewer.ts');

/** The viewer has a sheet of its own, which a page loads together with the first figure. */
function loadStyles(address: string): Promise<void> {
  const known = document.querySelector<HTMLLinkElement>(`link[href="${address}"]`);
  if (known) return Promise.resolve();
  return new Promise((done, fail) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = address;
    link.onload = () => done();
    link.onerror = () => {
      link.remove();
      fail(new Error(address));
    };
    document.head.append(link);
  });
}

export function enhanceFigures(): void {
  for (const link of document.querySelectorAll<HTMLAnchorElement>('.ns-diagram__open > a')) {
    const picture = link.href;
    const data = picture.replace(/\.svg$/, '.json');
    const styles = picture.replace(/assets\/diagrams\/[^/]*$/, 'docs-ui/viewer.css');
    link.setAttribute('role', 'button');
    link.setAttribute('aria-haspopup', 'dialog');
    // The first sign of interest loads what the viewer needs.
    for (const event of ['pointerenter', 'focus']) {
      link.addEventListener(event, () => {
        void loadViewer().then(({ load }) => load(data)).catch(() => {});
        void loadStyles(styles).catch(() => {});
      }, { once: true });
    }
    let isOpening = false;
    const open = async (): Promise<void> => {
      if (isOpening) return;
      isOpening = true;
      try {
        const { load, openViewer } = await loadViewer();
        const [figure] = await Promise.all([load(data), loadStyles(styles)]);
        openViewer(figure, link);
      } catch {
        location.assign(picture);
      } finally {
        isOpening = false;
      }
    };
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      void open();
    });
    link.addEventListener('keydown', (event) => {
      if (event.key !== ' ') return;
      event.preventDefault();
      void open();
    });
  }
}

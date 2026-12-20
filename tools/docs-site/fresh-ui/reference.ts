/** The reference page needs theme and size messages only. */
const docsScheme = (): 'light' | 'dark' =>
  document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light';

/** Component reference previews follow the docs scheme and grow to their content. */
function reference(frame: HTMLIFrameElement): void {
  const post = (): void =>
    frame.contentWindow?.postMessage(
      { type: 'ns-builder-state', state: { scheme: docsScheme() } },
      location.origin,
    );
  addEventListener('message', (event) => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    if (event.data?.type === 'ns-preview-ready') post();
    if (event.data?.type !== 'ns-doc-preview-size') return;
    const height = Number(event.data.height);
    if (Number.isFinite(height)) frame.style.height = `${Math.max(240, Math.min(2000, height))}px`;
  });
  new MutationObserver(post).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-scheme'],
  });
}

const frame = document.querySelector<HTMLIFrameElement>('[data-component-preview]');
if (frame) reference(frame);

export const docsScheme = (): 'light' | 'dark' =>
  document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light';
export const fromPreview = (event: MessageEvent, frame: HTMLIFrameElement, type: string): boolean =>
  event.origin === location.origin && event.source === frame.contentWindow &&
  event.data?.type === type;

/** Component reference previews follow the docs scheme and grow to their content. */
export function reference(frame: HTMLIFrameElement): void {
  const post = (): void =>
    frame.contentWindow?.postMessage(
      { type: 'ns-builder-state', state: { scheme: docsScheme() } },
      location.origin,
    );
  addEventListener('message', (event) => {
    if (fromPreview(event, frame, 'ns-preview-ready')) post();
    if (!fromPreview(event, frame, 'ns-doc-preview-size')) return;
    const height = Number(event.data.height);
    if (Number.isFinite(height)) frame.style.height = `${Math.max(112, Math.min(2000, height))}px`;
  });
  new MutationObserver(post).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-scheme'],
  });
}

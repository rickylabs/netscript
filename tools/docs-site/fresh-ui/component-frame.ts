/** Only accept messages from this preview on the same origin. */
export const fromPreview = (event: MessageEvent, frame: HTMLIFrameElement, type: string): boolean =>
  event.origin === location.origin && event.source === frame.contentWindow &&
  event.data?.type === type;

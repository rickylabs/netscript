/**
 * The builder on a narrow screen. The settings follow the preview, also for the keyboard and screen
 * readers. While they scroll, a part of the preview stays in view above them.
 */

/** The same width as in `styles.css`. */
const NARROW = '(max-width: 1100px)';
/** Room over the title of the screen in the part that stays. */
const ROOM = 12;

/** Place the settings, and keep the sizes that the stylesheet needs for the preview. */
export function narrowLayout(root: HTMLElement, frame: HTMLIFrameElement): void {
  const narrow = matchMedia(NARROW);
  const settings = root.querySelector<HTMLElement>('#ns-settings')!;
  const view = root.querySelector<HTMLElement>('.ns-builder__view')!;
  const shown = root.querySelector<HTMLElement>('.ns-builder__window')!;
  const measure = (): void => {
    if (!narrow.matches) return;
    const { bottom } = shown.getBoundingClientRect();
    // The settings cover the preview from below.
    const covered = Math.max(0, bottom - settings.getBoundingClientRect().top);
    shown.style.setProperty('--covered', `${covered}px`);
    // The bar of the app scrolls away first, so the part that stays begins at the title.
    const title = frame.contentDocument?.querySelector('h1')?.getBoundingClientRect().top ?? 0;
    const scale = frame.getBoundingClientRect().width / (frame.contentWindow?.innerWidth || 1);
    shown.style.setProperty('--above', `${Math.max(0, title * scale - ROOM)}px`);
  };
  const place = (): void => {
    if (narrow.matches) view.append(settings);
    else view.before(settings);
    measure();
  };
  // Another theme or screen moves the title. Its document watches its own size.
  let sizes: ResizeObserver | undefined;
  const watch = (): void => {
    const inside = frame.contentWindow as (Window & typeof globalThis) | null;
    const body = frame.contentDocument?.body;
    if (!inside || !body) return;
    sizes?.disconnect();
    sizes = new inside.ResizeObserver(measure);
    sizes.observe(body);
  };
  if (narrow.matches) place();
  narrow.addEventListener('change', place);
  addEventListener('scroll', measure, { passive: true });
  addEventListener('resize', measure, { passive: true });
  frame.addEventListener('load', watch);
  watch();
}

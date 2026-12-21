/**
 * The builder on a narrow screen. The settings follow the preview, also for the keyboard and screen
 * readers. While they scroll, a part of the preview stays in view above them.
 */

/** The same width as in `styles.css`. */
const NARROW = '(max-width: 1100px)';
/** Room over the title of the screen, and below its buttons, in the part that stays. */
const ROOM = 12;
/** The distance of the settings from the preview, also while they scroll. */
const GAP = 16;

/** Place the settings, and keep the sizes that the stylesheet needs for the preview. */
export function narrowLayout(root: HTMLElement, frame: HTMLIFrameElement): void {
  const narrow = matchMedia(NARROW);
  const settings = root.querySelector<HTMLElement>('#ns-settings')!;
  const view = root.querySelector<HTMLElement>('.ns-builder__view')!;
  const quick = root.querySelector<HTMLElement>('.ns-quick')!;
  const shown = root.querySelector<HTMLElement>('.ns-builder__window')!;
  const measure = (): void => {
    if (!narrow.matches) return;
    const { bottom } = shown.getBoundingClientRect();
    // The settings cover the preview from below.
    const covered = Math.max(0, bottom + GAP - quick.getBoundingClientRect().top);
    shown.style.setProperty('--covered', `${covered}px`);
    // Show the navigation while choosing its colors. Other rows keep the page title in view.
    const title = frame.contentDocument?.querySelector('h1');
    const top =
      settings.querySelector('.ns-group[open] :is([data-pick=sidebar],[data-pick=topbar])[open]')
        ? 0
        : title?.getBoundingClientRect().top ?? 0;
    const end = title?.closest('.ns-page-header')?.getBoundingClientRect().bottom;
    const scale = frame.getBoundingClientRect().width / (frame.contentWindow?.innerWidth || 1);
    shown.style.setProperty('--above', `${Math.max(0, top * scale - ROOM)}px`);
    const kept = end && Math.min((end - top) * scale + 2 * ROOM, innerHeight * 0.3);
    root.style.setProperty('--kept', kept ? `${kept}px` : '');
  };
  const place = (): void => {
    if (narrow.matches) view.append(settings);
    else view.before(settings);
    measure();
  };
  if (narrow.matches) place();
  narrow.addEventListener('change', place);
  addEventListener('scroll', measure, { passive: true });
  addEventListener('resize', measure, { passive: true });
  settings.addEventListener('toggle', measure, true);
  // The preview tells when it drew another theme or screen, or has another size.
  addEventListener('message', ({ source }) => source === frame.contentWindow && measure());
}

/** One real screen in ten themes. */
import { newAppCommand, type ThemeId } from '../../data/themes.ts';
import { clamp, narrow } from '../motion.ts';
import { writeCommand } from '../paint.ts';
import { onThemePick, pickedTheme, pickTheme } from '../theme-choice.ts';
import { type PreviewSize, ThemePreview } from '../theme-preview.ts';

/** The screen has the layout of this width, and becomes smaller with the page. */
const LAYOUT = { wide: 1400, phone: 390 } as const;
const PHONE_HEIGHT = 688;

export function start(section: HTMLElement): void {
  const names = section.querySelector<HTMLElement>('.words')!;
  const buttons = [...names.querySelectorAll('button')];
  const frame = section.querySelector('iframe')!;
  const command = section.querySelector('.field code')!;
  const builder = section.querySelector<HTMLAnchorElement>('[data-builder]')!;
  const view = frame.parentElement!;

  function place(): PreviewSize {
    const width = view.clientWidth;
    const layout = Math.max(width, narrow.matches ? LAYOUT.phone : LAYOUT.wide);
    const scale = width / layout;
    Object.assign(frame.style, {
      width: `${layout}px`,
      height: `${100 / scale}%`,
      transform: scale < 1 ? `scale(${scale})` : '',
      transformOrigin: '0 0',
    });
    const goal = narrow.matches ? PHONE_HEIGHT : clamp(innerWidth * .68, 620, 980);
    return { scale, goal: goal / scale };
  }

  function mark(theme: string): void {
    for (const button of buttons) button.setAttribute('aria-pressed', `${button.value === theme}`);
    const { code } = buttons.find(({ value }) => value === theme)!.dataset;
    writeCommand(command, newAppCommand(code!));
    const address = new URL(builder.href);
    address.searchParams.set('preset', code!);
    builder.href = address.href;
  }

  mark(pickedTheme());
  const preview = new ThemePreview(frame, { theme: pickedTheme(), place });
  onThemePick((theme, x) => {
    mark(theme);
    void preview.setTheme(theme, x);
  });
  names.addEventListener('click', ({ target }) => {
    const button = (target as Element).closest('button');
    if (!button) return;
    const at = button.getBoundingClientRect();
    const window = view.getBoundingClientRect();
    pickTheme(button.value as ThemeId, clamp((at.x + at.width / 2 - window.x) / window.width));
  });
}

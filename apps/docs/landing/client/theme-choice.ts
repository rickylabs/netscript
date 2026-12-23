/** The theme that the reader picked. Every window on the page with a real screen shows it. */
import { FIRST_THEME, FIRST_THEME_ON_PHONE, type ThemeId } from '../data/themes.ts';
import { narrow } from './motion.ts';

/** `x` is where the reader picked it, as a share of the width of the window. */
type ThemeListener = (theme: ThemeId, x: number) => void;

const listeners: ThemeListener[] = [];
let picked: ThemeId = narrow.matches ? FIRST_THEME_ON_PHONE : FIRST_THEME;

export function pickedTheme(): ThemeId {
  return picked;
}

export function pickTheme(theme: ThemeId, x: number): void {
  if (theme === picked) return;
  picked = theme;
  for (const listener of listeners) listener(theme, x);
}

export function onThemePick(listener: ThemeListener): void {
  listeners.push(listener);
}

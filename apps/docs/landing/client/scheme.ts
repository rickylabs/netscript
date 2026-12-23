/**
 * The switches between light and dark. The page, the theme preview and the pictures change
 * together: the new scheme opens as a circle from the control that was pressed.
 */
import { chooseScheme, isDark, onScheme } from '../../client/theme.ts';
import { calm } from './motion.ts';
import { openAsCircle } from './reveal.ts';

/** The page does not wait longer than this for a part of it. */
const PART_LIMIT_MS = 200;
const PICTURE_RANGE = 200;

async function changeScheme(dark: boolean, control: Element): Promise<void> {
  if (dark === isDark()) return;
  const change = () => Promise.race([chooseScheme(dark ? 'dark' : 'light'), wait(PART_LIMIT_MS)]);
  if (!document.startViewTransition || calm.matches) return change();

  // The pictures of the other scheme are ready before the page changes.
  const pictures = [...document.images].filter((image) => isNear(image.closest('.shots') ?? image));
  await Promise.race([
    Promise.all(pictures.map((image) => image.decode().catch(() => {}))),
    wait(PART_LIMIT_MS),
  ]);
  const box = control.getBoundingClientRect();
  const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await openAsCircle(document, change, { at, duration: 720 });
}

/** Connect the button of the header and the switches inside the page. */
export function connectSchemeControls(): void {
  const button = document.querySelector<HTMLButtonElement>('[data-scheme-button]')!;
  button.addEventListener('click', () => changeScheme(!isDark(), button));
  onScheme((dark) => {
    button.firstElementChild!.toggleAttribute('data-on', dark);
    button.setAttribute('aria-label', dark ? 'Use the light theme' : 'Use the dark theme');
  });

  for (const group of document.querySelectorAll<HTMLElement>('[data-scheme-switch]')) {
    const buttons = [...group.querySelectorAll('button')];
    for (const choice of buttons) {
      choice.addEventListener('click', () => changeScheme(choice.value === 'dark', choice));
    }
    onScheme((dark) => {
      for (const choice of buttons) {
        choice.setAttribute('aria-pressed', `${(choice.value === 'dark') === dark}`);
      }
    });
  }
}

function isNear(element: Element): boolean {
  const { top, bottom } = element.getBoundingClientRect();
  return bottom > -PICTURE_RANGE && top < innerHeight + PICTURE_RANGE;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

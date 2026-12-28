/** The line of a field is a strand. A drop rests under the end of the text and goes with it. */
import { clamp, dropBetween, glide } from './motion.ts';
import { strand } from './shapes.ts';

const SVG = 'http://www.w3.org/2000/svg';
const EVENTS = ['input', 'change', 'keyup', 'pointerup', 'focus', 'blur'];

/** Returns a function that moves the drop after a script has changed the text. */
export function textMark(
  host: HTMLElement,
  field: HTMLInputElement | HTMLSelectElement,
): (now?: boolean) => void {
  const svg = document.createElementNS(SVG, 'svg');
  const path = document.createElementNS(SVG, 'path');
  const ruler = document.createElement('span');
  svg.setAttribute('class', 'text-mark');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(path);
  ruler.className = 'text-mark__ruler';
  ruler.ariaHidden = 'true';
  host.append(svg, ruler);

  let width = 0;
  let r = 6;
  let half = 1.5;
  const drop = glide((front, end) => {
    const beads = dropBetween(front, end, r).map((bead) => ({ ...bead, foot: r * 2.7 }));
    path.setAttribute('d', strand(beads, half, width - half, 0, half, { melt: 3, whole: true }));
  }, 15);

  function place(now = false): void {
    width = host.clientWidth;
    if (!width) return;
    const style = getComputedStyle(field);
    const typing = document.activeElement === field && field instanceof HTMLInputElement;
    ruler.style.font = style.font;
    ruler.style.letterSpacing = style.letterSpacing;
    ruler.textContent = field instanceof HTMLSelectElement
      ? field.selectedOptions[0]?.label ?? ''
      : field.value.slice(0, typing ? field.selectionEnd ?? undefined : undefined);
    [r, half] = typing ? [8, 2] : [6, 1.5];
    const start = field.getBoundingClientRect().left - host.getBoundingClientRect().left;
    drop.to(clamp(start + ruler.offsetWidth, 16, Math.max(16, width - 16)), now);
  }

  for (const event of EVENTS) {
    field.addEventListener(event, () => requestAnimationFrame(() => place()));
  }
  new ResizeObserver(() => place(true)).observe(host);
  document.fonts.ready.then(() => place(true));
  return place;
}

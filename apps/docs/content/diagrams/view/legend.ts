/** What the shapes and the arrows of a diagram mean. */
import { shapesOf } from '../mod.ts';
import type { Diagram } from '../types.ts';
import { escapeHtml } from './html.ts';

/** A shape of the diagrams, or the orange point that marks the subject of the page. */
export type Sign = 'run' | 'store' | 'part' | 'choice' | 'subject';

const NAMES: Readonly<Record<Sign, string>> = {
  run: 'Runs',
  store: 'Keeps data',
  part: 'Written or received',
  choice: 'Decides',
  subject: 'Subject of the page',
};
const SIGNS = Object.keys(NAMES) as Sign[];

const SWATCHES: Readonly<Record<Sign, string>> = {
  run: '<rect class="dg-work" width="26" height="14" rx="7"/>',
  store: '<rect class="dg-bead-store" width="26" height="14" rx="7"/>',
  part: '<rect class="dg-bead-part" x=".5" y=".5" width="25" height="13"/>',
  choice: '<rect class="dg-ring" x="1.25" y="1.25" width="23.5" height="11.5" rx="5.75"/>',
  subject: '<circle class="dg-signal" cx="13" cy="7" r="5"/>',
};
const BEADS: Readonly<Record<Exclude<Sign, 'subject'>, string>> = {
  run: '<circle class="dg-work" cx="11" cy="11" r="10"/>',
  store: '<circle class="dg-bead-store" cx="11" cy="11" r="10"/>',
  part: '<rect class="dg-bead-part" x="2.5" y="2.5" width="17" height="17"/>',
  choice: '<circle class="dg-ring" cx="11" cy="11" r="8.75"/>',
};

/** The sign of a part in the list. It has the shape and the tone that the part has in the drawing. */
export function bead(sign: string, strong = false): string {
  const shape = BEADS[sign as keyof typeof BEADS] ?? BEADS.run;
  const point = strong ? '<circle class="dg-signal" cx="11" cy="11" r="4"/>' : '';
  return `<svg class="dg dg-bead" width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">${shape}${point}</svg>`;
}

function swatch(sign: Sign): string {
  return `<svg class="dg" width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">${
    SWATCHES[sign]
  }</svg>`;
}

function arrow(dotted: boolean): string {
  const line = dotted
    ? '<path class="dg-dots" d="M1.6 7H15"/>'
    : '<path class="dg-line" d="M1.25 7H17"/>';
  return `<svg class="dg" width="30" height="14" viewBox="0 0 30 14" aria-hidden="true">${line}` +
    '<path class="dg-end" d="M29 7L18 .5Q19 4.8 14 5.75V8.25Q19 9.2 18 13.5Z"/></svg>';
}

/** What the arrows say, where they have no words of their own. */
export function arrowLegend(diagram: Diagram): string {
  if (diagram.kind !== 'flow') return '';
  const { solid, dotted } = diagram.meaning;
  const entry = (text: string | undefined, dots: boolean): string =>
    text ? `<span>${arrow(dots)}${escapeHtml(text[0].toUpperCase() + text.slice(1))}</span>` : '';
  return entry(solid, false) + entry(dotted, true);
}

/** The signs that a drawing uses. */
export function signsOf(diagram: Diagram): Set<Sign> {
  const used = new Set([...shapesOf(diagram).values()].map((shape) => shape.split(' ')[0] as Sign));
  if (diagram.kind === 'flow' && diagram.nodes.some((node) => node.strong)) used.add('subject');
  return used;
}

/** One kind of sign explains itself, so it has no legend. */
export function legend(signs: ReadonlySet<Sign>, beads = false, arrows = ''): string {
  const rows = SIGNS.filter((sign) => signs.has(sign));
  if (rows.length < 2 && !arrows) return '';
  const drawn = (sign: Sign): string => {
    if (!beads) return swatch(sign);
    return sign === 'subject' ? bead('run', true) : bead(sign);
  };
  return `<div class="dg-legend">${
    rows.map((sign) => `<span>${drawn(sign)}${NAMES[sign]}</span>`).join('')
  }${arrows}</div>`;
}

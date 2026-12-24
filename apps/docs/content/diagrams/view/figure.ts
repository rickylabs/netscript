/** What a page shows of a diagram: a drawing for each width where one fits, and a list for the rest. */
import { fit, shapesOf, svgBody } from '../mod.ts';
import type { Diagram, Drawing } from '../types.ts';
import { classes } from './html.ts';
import { arrowLegend, legend } from './legend.ts';
import { listHtml } from './list.ts';

/** The widths of an article: a desktop, a window beside another one, and a phone. */
const COLUMNS = [712, 560, 358] as const;

/**
 * Where a drawing starts to be shown. `docs/site/styles/figures.css` has one rule for each step, so
 * a drawing never gets smaller than it was made.
 */
export const STEPS: readonly number[] = [
  288,
  328,
  343,
  358,
  400,
  440,
  480,
  520,
  560,
  600,
  640,
  680,
  712,
];

/** Stands for the words that the page gives a figure, and for the name of the figure on the page. */
export const ALT = '%alt%';
export const ID = '%id%';

function svg({ drawing, of }: { drawing: Drawing; of: Diagram }): string {
  const width = Math.ceil(drawing.w);
  const height = Math.ceil(drawing.h);
  const step = STEPS.find((s) => s >= width)!;
  return `<svg ${classes('dg', `from-${step}`)} width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}" role="img" aria-label="${ALT}" aria-describedby="${ID}-text">${
      svgBody(drawing, shapesOf(of))
    }</svg>`;
}

/** The figure without its caption. Widths without a drawing of their own show the list. */
export async function figureHtml(diagram: Diagram): Promise<string> {
  const drawings: Drawing[] = [];
  for (const column of COLUMNS) {
    const { drawing, fits } = await fit(diagram, column);
    const last = drawings.at(-1);
    if (fits && (!last || drawing.w < last.w)) drawings.push(drawing);
  }
  const arrows = arrowLegend(diagram);
  return `${drawings.map((drawing) => svg({ drawing, of: diagram })).join('')}` +
    `<div class="ns-diagram__list" id="${ID}-text">${listHtml(diagram)}</div>` +
    (drawings.length && arrows ? legend(new Set(), false, arrows) : '');
}

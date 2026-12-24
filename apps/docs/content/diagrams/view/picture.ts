/** The picture of a diagram as a file of its own, for a Markdown copy and for a page without script. */
import type { Palette } from '../../../tasks/palette.ts';
import { declarations } from '../../../tasks/palette.ts';
import { fit, shapesOf, svgBody } from '../mod.ts';
import type { Diagram } from '../types.ts';
import { escapeHtml } from './html.ts';

const WIDTH = 1100;
const MARGIN = 32;

/** `css` holds the rules of the shapes, and `palette` the colours that they use. */
export async function pictureSvg(diagram: Diagram, css: string, palette: Palette): Promise<string> {
  const { drawing } = await fit(diagram, WIDTH);
  const [width, height] = [drawing.w, drawing.h].map((side) => Math.ceil(side) + MARGIN * 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" class="dg" width="${width}" height="${height}" ` +
    `viewBox="${-MARGIN} ${-MARGIN} ${width} ${height}" role="img" aria-label="${
      escapeHtml(diagram.name)
    }"><style>.dg{${declarations(palette.light)};background:var(--canvas)}` +
    `@media (prefers-color-scheme:dark){.dg{${declarations(palette.dark)}}}${css}</style>${
      svgBody(drawing, shapesOf(diagram))
    }</svg>\n`;
}

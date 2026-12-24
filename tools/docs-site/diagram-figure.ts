/** Gives a committed figure the words and the name that it has on a page. */

const escapeAttribute = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

const DIAGRAM = /\/assets\/diagrams\/([a-z0-9-]+)\.svg$/;

/** The name of a diagram from the address of its picture. */
export function diagramName(src: string): string {
  const name = DIAGRAM.exec(src)?.[1];
  if (!name) throw new Error(`Unsupported diagram source: ${src}`);
  return name;
}

/**
 * The HTML of a figure. Its drawings get `alt` as their name, and the list below them, which says
 * the same in words, is their description.
 */
export function diagramFigure(figure: string, name: string, alt: string): string {
  if (!alt?.trim()) throw new Error(`The diagram ${name} needs an alt text.`);
  if (!figure.includes('%id%-text')) throw new Error(`The figure of ${name} has no list.`);
  return figure.trim()
    .replaceAll('%alt%', () => escapeAttribute(alt))
    .replaceAll('%id%', `diagram-${name}`);
}

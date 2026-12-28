/** Builds what a preview shows. The text of a page goes in as text and never as markup. */
import type { Section } from './read.ts';

const NAME = 'ns-link-preview';

/** The place of the section, and one element with its title and its code or first sentences. */
export function contentOf({ place, title, code, text }: Section): HTMLElement[] {
  const content = element('div', 'in', element('p', 'title', title));
  if (code) {
    const lines = code.flatMap((line, index) => [
      index > 0 ? '\n' : '',
      ...line.map(([text, className]) => {
        if (!className) return text;
        const piece = element('i', '', text);
        piece.className = className;
        return piece;
      }),
    ]);
    const block = element('pre', 'code', element('code', '', ...lines));
    block.setAttribute('aria-hidden', 'true');
    content.append(block);
  }
  if (text) {
    const pieces = typeof text === 'string' ? [text] : text.map(({ text, isCode }) => {
      // A name stays on one line, unless it is as long as one.
      return isCode ? element('code', text.length < 44 ? 'name' : '', text) : text;
    });
    content.append(element('p', 'text', ...pieces));
  }
  return place ? [element('p', 'place', place), content] : [content];
}

function element(tag: string, part: string, ...children: (string | Node)[]): HTMLElement {
  const made = document.createElement(tag);
  if (part) made.className = `${NAME}__${part}`;
  made.append(...children);
  return made;
}

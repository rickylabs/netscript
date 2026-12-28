/** A diagram as text, in reading order. A phone shows it where a drawing would be too small. */
import { type Step, takingPart, toSteps } from '../list.ts';
import type { Diagram, Line } from '../types.ts';
import { classes, escapeHtml, words } from './html.ts';
import { bead, legend, type Sign } from './legend.ts';

const FORWARD = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">' +
  '<path d="M4.5 12H19M13.2 6.2L19 12L13.2 17.8"/></svg>';

const isWord = (step?: Step): boolean => step?.shape === 'outside';

function targets(next: Step['next']): string {
  return next.map((n) =>
    `<div ${
      classes('dg-to', n.dotted && 'is-dotted')
    }>${FORWARD}<span><i class="dg-sr">to </i><em>${words(n.to)}</em>${
      n.label.text ? `, ${words(n.label)}` : ''
    }</span></div>`
  ).join('');
}

/** A column of a table: its name, its type and what it is for. */
const field = (line: Line): string =>
  `<small class="dg-field">${
    line.text.split(' ').map((word) => `<code>${escapeHtml(word)}</code>`).join(' ')
  }</small>`;

function cast(diagram: Diagram): string {
  const actors = takingPart(diagram);
  if (!actors.length) return '';
  return `<dl class="dg-cast">${
    actors.map((a) => `<dt>${words(a.title)}</dt><dd>${a.detail.map(words).join(', ')}</dd>`).join(
      '',
    )
  }</dl>`;
}

/** The whole list. With `legends` it starts with what its signs mean. */
export function listHtml(diagram: Diagram, legends = false): string {
  const steps = toSteps(diagram);
  const isNumbered = diagram.kind === 'sequence';
  const signs = new Set<Sign>();

  function sign(step: Step, index: number): string {
    if (isNumbered) return `<span class="dg-bead dg-number">${index + 1}</span>`;
    if (isWord(step)) return '';
    signs.add(step.shape as Sign);
    if (step.strong) signs.add('subject');
    return bead(step.shape, step.strong);
  }

  /** The line of the list joins two signs. It never starts or ends at a part without one. */
  function joins(from?: Step, to?: Step): boolean {
    return Boolean(from?.leadsOn) && (isNumbered || !isWord(from) && !isWord(to));
  }

  function one(step: Step, index: number): string {
    const look = classes(
      'dg-step',
      joins(step, steps[index + 1]) && 'is-joined',
      !isNumbered && isWord(step) && 'is-word',
    );
    const detail = step.detail.map((line) =>
      diagram.kind === 'model' ? field(line) : `<small>${words(line)}</small>`
    );
    return `<div ${look} role="listitem">${sign(step, index)}<b>${words(step.title)}</b>${
      detail.join('')
    }${targets(step.next)}</div>`;
  }

  function group(part: Step[], index: number): string {
    // Parts that only have a name stand beside each other.
    const isPlain = part.length > 1 && part.every((s) => !s.detail.length && !s.next.length);
    const [first] = part;
    const look = classes(
      'dg-group-of',
      !isPlain && !isNumbered && joins(steps[index - 1], first) && 'is-entered',
      !isPlain && joins(part.at(-1), steps[index + part.length]) && 'is-left',
    );
    const within = first.within ? `<small>in ${words(first.within)}</small>` : '';
    const body = isPlain
      ? `<ul class="dg-names">${part.map((s) => `<li>${words(s.title)}</li>`).join('')}</ul>`
      : `<div role="list">${part.map((s, i) => one(s, index + i)).join('')}</div>`;
    return `<div ${look} role="listitem"><div class="dg-head"><p>${
      words(first.group!)
    }</p>${within}${targets(first.groupNext)}</div>${body}</div>`;
  }

  let entries = '';
  for (let i = 0; i < steps.length;) {
    const name = steps[i].group?.text;
    if (!name) {
      entries += one(steps[i], i);
      i++;
      continue;
    }
    let end = i;
    while (steps[end + 1]?.group?.text === name) end++;
    entries += group(steps.slice(i, end + 1), i);
    i = end + 1;
  }
  return `${legends ? legend(signs, true) : ''}${
    cast(diagram)
  }<div class="dg-steps" role="list" aria-label="${escapeHtml(diagram.name)}">${entries}</div>`;
}

import type { Drawing, Mark, Part } from './types.ts';

const escape = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const n = (value: number): number => Math.round(value * 100) / 100;

function element(m: Mark): string {
  const name = (extra = '') => `class="${m.c.split(' ').map((c) => `dg-${c}`).join(' ')}${extra}"`;
  if (m.t === 'path') return `<path ${name()} d="${m.d}"/>`;
  if (m.t === 'dot') return `<circle ${name()} cx="${n(m.x)}" cy="${n(m.y)}" r="${m.r}"/>`;
  if (m.t === 'rect') {
    const round = m.r ? ` rx="${n(m.r)}"` : '';
    return `<rect ${name()} x="${n(m.x)}" y="${n(m.y)}" width="${n(m.w)}" height="${
      n(m.h)
    }"${round}/>`;
  }
  const anchor = m.anchor ? ` text-anchor="${m.anchor}"` : '';
  return `<text ${name(m.code ? ' dg-code' : '')} x="${n(m.x)}" y="${n(m.y)}"${anchor}>${
    escape(m.s)
  }</text>`;
}

function part(
  p: Part,
  shapes: ReadonlyMap<string, string>,
  groups?: ReadonlyMap<string, string>,
): string {
  const shape = shapes.get(p.id);
  const classes = ['dg-' + p.kind, ...(p.kind === 'node' && shape ? ['dg-is-' + shape] : [])];
  const ends = p.from ? ` data-from="${escape(p.from)}" data-to="${escape(p.to!)}"` : '';
  const group = groups?.get(p.id);
  const inside = group && p.kind === 'node' ? ` data-group="${escape(group)}"` : '';
  const move = p.at ? ` transform="translate(${p.at.x} ${p.at.y})"` : '';
  return `<g class="${classes.join(' ')}" data-part="${escape(p.id)}"${inside}${ends}${move}>${
    p.marks.map(element).join('')
  }</g>`;
}

/** The drawing without the element around it. Colours come from the style sheet. */
export function svgBody(
  drawing: Drawing,
  shapes: ReadonlyMap<string, string>,
  groups?: ReadonlyMap<string, string>,
): string {
  return drawing.parts.map((p) => part(p, shapes, groups)).join('');
}

import type { Drawing, Mark } from './types.ts';

const escape = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export const roles: Record<string, string> = {
  ink: 'fg',
  muted: 'muted-fg',
  canvas: 'bg',
  plate: 'depth-plate',
  well: 'depth-well',
  line: 'depth-line',
  edge: 'depth-edge',
  control: 'depth-control',
  wallT: 'depth-wall-top',
  wallR: 'depth-wall-right',
  qL: 'depth-left-quiet',
  qB: 'depth-bottom-quiet',
  sL: 'depth-left-signal',
  sB: 'depth-bottom-signal',
};
const token = (name: string): string => {
  if (!roles[name]) throw new Error('Unknown diagram colour ' + name);
  return `var(--ns-${roles[name]})`;
};

function element(m: Mark): string {
  if (m.t === 'rect') {
    const stroke = m.stroke ? ` stroke="${token(m.stroke)}"` : '';
    const fill = m.fill ? token(m.fill) : 'none';
    return `<rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" fill="${fill}"${stroke}/>`;
  }
  if (m.t === 'fill') return `<path d="${m.d}" fill="${token(m.c)}"/>`;
  if (m.t === 'line') {
    const dash = m.dash ? ` stroke-dasharray="${m.dash}"` : '';
    return `<path d="${m.d}" fill="none" stroke="${token(m.c)}" stroke-width="${m.w}"${dash}/>`;
  }
  if (m.size < 12) throw new Error('Diagram labels need at least 12 px.');
  const anchor = m.anchor && m.anchor !== 'start' ? ` text-anchor="${m.anchor}"` : '';
  const weight = m.bold ? ' font-weight="500"' : '';
  const family = m.mono ? ' font-family="var(--ns-font-mono)"' : '';
  const color = token(m.c ?? 'ink');
  return `<text x="${m.x}" y="${m.y}" font-size="${m.size}" fill="${color}"${anchor}${weight}${family}>${
    escape(m.s)
  }</text>`;
}

/** Write a drawing as SVG. Colours stay CSS variables, so one file serves light and dark. */
export function toSvg(drawing: Drawing, label: string): string {
  const { w, h, marks } = drawing;
  const size = `width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"`;
  const body = marks.map(element).join('');
  return `<svg class="diagram" ${size} role="img" aria-label="${escape(label)}">${body}</svg>`;
}

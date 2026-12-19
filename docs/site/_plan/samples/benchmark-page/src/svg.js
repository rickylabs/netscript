import { squares, ST } from './core.js';
export const V = (c) => `var(--x-${c})`;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
export const attrs = (e) => {
  const a = {};
  if (e.k === 'r') Object.assign(a, { x: e.x, y: e.y, width: e.w, height: e.h });
  if (e.k === 'p') a.d = e.d;
  if (e.k === 'u') a.d = squares(e.x, e.y, e.n, e.rows, e.z, e.gap, e.from);
  if (e.k === 'c') Object.assign(a, { cx: e.x, cy: e.y, r: e.r });
  if (e.k === 't') Object.assign(a, { x: e.x, y: e.y });
  if (e.o !== undefined) a.opacity = e.o;
  return a;
};
export const statics = (e) =>
  e.k === 't'
    ? {
      class: 'x-' + e.st,
      fill: V(e.c),
      'text-anchor': { s: 'start', m: 'middle', e: 'end' }[e.a],
      ...(e.halo
        ? {
          stroke: V(e.halo),
          'stroke-width': 5,
          'paint-order': 'stroke',
          'stroke-linejoin': 'round',
        }
        : {}),
      ...(e.rot ? { transform: `rotate(${e.rot} ${e.x} ${e.y})` } : {}),
    }
    : {
      fill: e.f ? V(e.f) : 'none',
      ...(e.s ? { stroke: V(e.s), 'stroke-width': e.sw || 1 } : {}),
      ...(e.dash ? { 'stroke-dasharray': e.dash.join(' ') } : {}),
    };
export const TAG = { r: 'rect', p: 'path', c: 'circle', t: 'text', u: 'path' };
export const svg = (g) =>
  `<svg viewBox="0 0 ${g.w} ${g.h}" width="${g.w}" height="${g.h}" class="xs">${
    g.els.map((e) =>
      `<${TAG[e.k]} ${
        Object.entries({ ...attrs(e), ...statics(e) }).map(([k, v]) => `${k}="${v}"`).join(' ')
      }${e.k === 't' ? `>${esc(e.s)}</text>` : '/>'}`
    ).join('')
  }</svg>`;
export const TYPE = Object.entries(ST).map(([k, [f, z, l, w]]) =>
  `.x-${k}{font:${w} ${z}px/${l}px ${f === 'm' ? 'var(--fm)' : 'var(--fs)'}${
    z > 24 ? ';letter-spacing:-.02em' : ''
  }}`
).join('');
export const LIGHT = {
  c5: '#00856c',
  onC2: '#ffffff',
  line2: '#dcddd9',
  wellp: '#f1f1ef',
  b0: '#e9f1fb',
  b1: '#cfe1f6',
  b2: '#9cc2ee',
  b3: '#1f6fd0',
  b4: '#174f96',
  b5: '#0f3566',
  onH: '#ffffff',
  onO: '#ffffff',
  onB: '#ffffff',
  ink: '#17181b',
  muted: '#50545b',
  subtle: '#5b6067',
  line: '#dcddd9',
  edge: '#85898f',
  plate: '#ffffff',
  canvas: '#f9f9f8',
  well: '#f1f1ef',
  well2: '#e3e4e1',
  wallT: '#d3d5d2',
  bar: '#ccd0cf',
  sig: '#f54b1b',
  sigL: '#c2380c',
  sigB: '#f58a66',
  onSig: '#17181b',
  sideL2: '#6d7278',
  sideB2: '#a9adb0',
  qL: '#7c8188',
  qB: '#b1b5b8',
  c2: '#1f6fd0',
  c2L: '#174f96',
  c2B: '#8db4e4',
  c3: '#b98500',
  c3L: '#7f5b00',
  c3B: '#dcc07a',
  c4: '#7a4fc4',
  c4L: '#56369b',
  c4B: '#bda6e2',
  h0: '#f0f1ef',
  h1: '#dfe1df',
  h2: '#c3c8c8',
  h3: '#70767c',
  h4: '#474c52',
  h5: '#17181b',
  o0: '#fff0ea',
  o1: '#ffd9cb',
  o2: '#ffaf93',
  o3: '#cf3f10',
  o4: '#9c2c08',
  o5: '#6e1e04',
  onHeat: '#ffffff',
  onHeatO: '#ffffff',
};
export const DARK = {
  c5: '#2fa491',
  onC2: '#17181b',
  line2: '#2a2f34',
  wellp: '#0a0b0d',
  b0: '#182638',
  b1: '#1f3a5c',
  b2: '#2c5a94',
  b3: '#4a8be0',
  b4: '#8ab6ee',
  b5: '#c3dafa',
  onH: '#17181b',
  onO: '#17181b',
  onB: '#17181b',
  ink: '#f4f4f2',
  muted: '#bfc3ca',
  subtle: '#9aa1ab',
  line: '#2a2f34',
  edge: '#89919b',
  plate: '#1a1d21',
  canvas: '#0f1113',
  well: '#0a0b0d',
  well2: '#31363c',
  wallT: '#000000',
  bar: '#434a52',
  sig: '#ff6741',
  sigL: '#ff9a76',
  sigB: '#a8401f',
  onSig: '#17181b',
  sideL2: '#a3aab3',
  sideB2: '#5c636b',
  qL: '#6b727b',
  qB: '#464c54',
  c2: '#4a8be0',
  c2L: '#8ab6ee',
  c2B: '#2b5894',
  c3: '#c08a1e',
  c3L: '#dcb563',
  c3B: '#7a5711',
  c4: '#9a72dc',
  c4L: '#bfa4ea',
  c4B: '#5f4492',
  h0: '#23272c',
  h1: '#2f343a',
  h2: '#454c54',
  h3: '#858d97',
  h4: '#b9bfc6',
  h5: '#f4f4f2',
  o0: '#2c1c16',
  o1: '#4a281b',
  o2: '#74371f',
  o3: '#e8613a',
  o4: '#ff9a76',
  o5: '#ffc7b1',
  onHeat: '#17181b',
  onHeatO: '#17181b',
};
export const vars = (t) => Object.entries(t).map(([k, v]) => `--x-${k}:${v}`).join(';');

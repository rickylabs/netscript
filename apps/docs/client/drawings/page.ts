/** Writes the HTML around a stage. Runs when the page is built, so none of it is downloaded twice. */
import { line, type Pt, shape, sides } from './shape.ts';

export interface Page {
  id: string;
  title: string;
  lead: string;
  /** Stage height, wide and on a phone. */
  h: [number, number];
  /** Height of the chart. */
  hc: number;
  steps: { name: string; text: string; goals: string[] }[];
  hint: string;
  /** Extra controls: name, first text, and the step in which they appear. */
  controls: [string, string, number][];
  /** Buttons that lie on the stage, as `name, label, wide box, phone box`. */
  hot: [string, string, number[], number[]][];
  /** Anything else that lies on the stage. */
  extra?: string;
  counts: string[];
  symbols: Record<string, string>;
  css?: string;
}

/** A small object for the text: the same shape and the same colours as on the stage. */
export function mark(
  state: string,
  p: readonly Pt[],
  { t = 2.6, x = 4.5, y = 1.5, more = '' }: { t?: number; x?: number; y?: number; more?: string } =
    {},
): string {
  const [l, b] = sides(p, t, 1);
  return `<g class="o ${state}" transform="translate(${x} ${y})"><path class="l" d="${l}"/><path class="b" d="${b}"/><path class="f" d="${
    line(p)
  }"/>${more}</g>`;
}
export const slip: Pt[] = shape(14, 14, 4), env: Pt[] = shape(16, 11.5);
export const flap = '<path class="i" style="stroke-width:1" d="M.5.5L8 5.5L15.5.5"/>';

export const css = (p: Page): string =>
  p.hot.map(([k, , a, b]) => {
    const box = ([x, y, w, h]: number[]) =>
      `${x < 0 ? 'right:' + -x : 'left:' + x}px;top:${y}px;width:${w}px;height:${h}px`;
    return `#${p.id} [data-a=${k}].hot{${
      box(a)
    }}@container(max-width:599px){#${p.id} [data-a=${k}].hot{left:auto;right:auto;${box(b)}}}`;
  }).join('') + (p.css ?? '');

export function html(p: Page, shots: { wide: string; tall: string; chart: string[] }): string {
  const sym = (s: string) =>
    s.replace(/(\S+ )?\{(\w+)\}([.,]?)/g, (_, word, k, dot) => {
      if (!p.symbols[k]) throw new Error(`${p.id}: no symbol ${k}`);
      // A symbol never leaves its word at the end of a line.
      const [a, b] = word ? [`<span class="nb">${word}`, dot + '</span>'] : ['', dot];
      return `${a}<svg class="y${dot && ' p'}" data-y="${k}" data-o="${k}" ${
        k === 'held' ? `style="width:16px" viewBox="2.5 0 16 20"` : `viewBox="0 0 22 20"`
      } aria-hidden="true">${p.symbols[k]}</svg>${b}`;
    });
  return `<section class="sim" id="${p.id}" data-step="0" style="--h:${p.h[0]}px;--ht:${
    p.h[1]
  }px;--hc:${p.hc}px" aria-label="${p.title}">
<h2 class="h3">${p.title}</h2>
<p class="lead">${sym(p.lead)}</p>
<nav class="steps need" aria-label="${p.title} steps">${
    p.steps.map((s, i) =>
      `<button type="button" class="pl" data-s><b>${i + 1}</b><span>${s.name}</span></button>`
    ).join('')
  }</nav>
<div class="copy need">${
    p.steps.map((s, i) =>
      `<div data-p="${i}"><div>${sym(s.text)}</div><div><ul class="goals">${
        s.goals.map((g, j) => `<li data-g="${i}.${j}"><i class="vh">To do: </i>${sym(g)}</li>`)
          .join('')
      }</ul>${
        i < p.steps.length - 1
          ? `<button type="button" class="next" data-next>Next: ${p.steps[i + 1].name}</button>`
          : ''
      }</div></div>`
    ).join('')
  }</div>
<div class="stage"><svg class="shot wide" aria-hidden="true">${shots.wide}</svg><svg class="shot tall" aria-hidden="true">${shots.tall}</svg><svg class="live" aria-hidden="true"></svg>${
    p.hot.map(([k, t]) =>
      `<button type="button" class="hot need" data-a="${k}" aria-label="${t}"></button>`
    ).join('')
  }${p.extra ?? ''}</div>
<p class="words need" aria-hidden="true">${sym(p.hint)}</p>
<div class="vh" role="status"></div>
<div class="bar need"><button type="button" class="q reset">Reset</button><button type="button" class="q slow"><span>Speed 1×</span></button><span class="gap"></span>${
    p.controls.map(([k, t, from]) =>
      `<button type="button" class="pl" data-a="${k}" data-from="${from}"><span>${t}</span></button>`
    ).join('')
  }</div>
<div class="yours"><header><h3>Timeline</h3><dl class="need">${
    p.counts.map((c) => `<div><dt>${sym(c)}</dt><dd>0</dd></div>`).join('')
  }</dl></header><div class="run"><svg class="shot wide" aria-hidden="true">${
    shots.chart[0]
  }</svg><svg class="shot tall" aria-hidden="true">${
    shots.chart[1]
  }</svg><svg class="live mine" aria-hidden="true"></svg></div>
<details class="need"><summary>Event log</summary><ol></ol></details></div>
<div hidden>${Object.keys(p.symbols).map((k) => sym(`{${k}}`)).join('')}</div>
</section>`;
}

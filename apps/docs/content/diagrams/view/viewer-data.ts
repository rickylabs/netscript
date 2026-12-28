/** What the viewer of a figure loads. The build writes one file for each diagram. */
import type { FigureData, Sheet } from '../../../client/figures/viewer.ts';
import { brief, draw, fit, shapesOf, svgBody } from '../mod.ts';
import type { Diagram, Drawing, Line } from '../types.ts';
import { escapeHtml, words } from './html.ts';
import { arrowLegend, legend, signsOf } from './legend.ts';
import { listHtml } from './list.ts';

/** The widths that a drawing of the viewer may have: with details, without them, and on a phone. */
const FULL = 1100;
const OVERVIEW = 900;
const PHONE = 366;

const plain = (text: string): Line => ({ text, code: false });

function sheet(drawing: Drawing, diagram: Diagram): Sheet {
  // The first part with an outline. A part outside of the system has only words.
  const spots = drawing.parts.filter((part) => part.kind === 'node').flatMap((part) =>
    part.marks.flatMap((mark) => {
      const at = part.at ?? { x: 0, y: 0 };
      if (mark.t === 'rect') {
        return [{ x: at.x + mark.x + mark.w / 2, y: at.y + mark.y + mark.h / 2 }];
      }
      return mark.t === 'dot' ? [{ x: at.x + mark.x, y: at.y + mark.y }] : [];
    })
  );
  const start = spots[0] ?? { x: drawing.w / 2, y: 0 };
  const groups = new Map(
    diagram.kind === 'flow'
      ? diagram.nodes.flatMap((n): [string, string][] => n.group ? [[n.id, n.group]] : [])
      : [],
  );
  return {
    w: Math.round(drawing.w),
    h: Math.round(drawing.h),
    start: { x: Math.round(start.x), y: Math.round(start.y) },
    svg: `<svg class="dg" role="group" aria-label="${escapeHtml(diagram.name)}">${
      svgBody(drawing, shapesOf(diagram), groups)
    }</svg>`,
  };
}

/** A phone gets a drawing with all details only where one fits. */
async function fullSheets(diagram: Diagram): Promise<Sheet[]> {
  const wide = (await fit(diagram, FULL)).drawing;
  const small = await fit(diagram, PHONE);
  const drawings = small.fits && small.drawing.w < wide.w ? [wide, small.drawing] : [wide];
  return drawings.map((drawing) => sheet(drawing, diagram));
}

/** Names, groups and arrows. A diagram without details has no overview of its own. */
async function overviewSheets(source: Diagram): Promise<Sheet[] | undefined> {
  const isDetailed = source.kind === 'flow' && source.nodes.some((node) => node.detail.length);
  if (!isDetailed && source.kind !== 'model') return undefined;
  const diagram = brief(source);
  const direction = source.kind === 'flow' ? source.direction : 'RIGHT';
  const drawn = async (width: number, room: number): Promise<Sheet> => {
    const own = await draw(diagram, {
      direction,
      detail: false,
      width,
      room,
      placement: 'BRANDES_KOEPF',
    });
    const drawing = own.w <= width ? own : (await fit(diagram, width, false)).drawing;
    return sheet(drawing, diagram);
  };
  return [await drawn(OVERVIEW, .55), await drawn(PHONE, .8)];
}

interface End {
  other: Line;
  label: Line;
}

function card(title: Line, detail: string, from: End[], to: End[]): string {
  const way = (word: string, ends: End[]): string => {
    const rows = ends.map(({ other, label }) =>
      `<dd>${words(other)}${label.text ? `<em>, ${words(label)}</em>` : ''}</dd>`
    );
    return rows.length ? `<dt>${word}</dt>${rows.join('')}` : '';
  };
  const ways = way('From', from) + way('To', to);
  return `<b>${words(title)}</b>${detail ? `<p>${detail}</p>` : ''}${
    ways ? `<dl>${ways}</dl>` : ''
  }`;
}

/** One card for each part: its name, its details, and where its arrows come from and go to. */
function cardsOf(diagram: Diagram): Record<string, string> {
  if (diagram.kind === 'model') {
    const { tables, links } = diagram;
    return Object.fromEntries(tables.map(({ name, columns }) => [
      name,
      card(
        plain(name),
        `${columns.length} columns`,
        links.filter((l) => l.to === name).map((l) => ({
          other: plain(l.from),
          label: plain(l.label),
        })),
        links.filter((l) => l.from === name).map((l) => ({
          other: plain(l.to),
          label: plain(l.label),
        })),
      ),
    ]));
  }
  const isFlow = diagram.kind === 'flow';
  const nodes = isFlow ? diagram.nodes : diagram.actors;
  // A large group is one shape in the overview, so it has a card too.
  const groups = isFlow ? diagram.groups : [];
  const arrows = isFlow ? diagram.edges : diagram.messages;
  const nameOf = ({ shape, title }: { shape: string; title: Line }): Line => {
    if (shape === 'start') return plain('Start');
    return shape === 'end' ? plain('End') : title;
  };
  const names = new Map<string, Line>([
    ...groups.map((g): [string, Line] => [g.id, g.title]),
    ...nodes.map((n): [string, Line] => [n.id, nameOf(n)]),
  ]);
  const ends = (own: (string | undefined)[]): [from: End[], to: End[]] => [
    arrows.filter((a) => own.includes(a.to)).map((a) => ({
      other: names.get(a.from)!,
      label: a.label,
    })),
    arrows.filter((a) => own.includes(a.from)).map((a) => ({
      other: names.get(a.to)!,
      label: a.label,
    })),
  ];
  const partsOf = (group: string) => nodes.filter((n) => 'group' in n && n.group === group);
  return Object.fromEntries([
    ...groups.map((g) => [
      g.id,
      card(g.title, partsOf(g.id).map((n) => words(n.title)).join(', '), ...ends([g.id])),
    ]),
    ...nodes.map((n) => [
      n.id,
      card(
        names.get(n.id)!,
        n.detail.map(words).join(', '),
        ...ends([n.id, 'group' in n ? n.group : undefined]),
      ),
    ]),
  ]);
}

export async function figureData(diagram: Diagram): Promise<FigureData> {
  return {
    title: diagram.name,
    overview: await overviewSheets(diagram),
    full: await fullSheets(diagram),
    list: listHtml(diagram, true),
    cards: cardsOf(diagram),
    key: legend(signsOf(diagram), false, arrowLegend(diagram)),
  };
}

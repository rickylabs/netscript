import type { TargetedKeyboardEvent, TargetedMouseEvent, VNode } from 'preact';
import type { HubIndex } from '../client/hub-state.ts';
import {
  armPath,
  FIGURE_WIDTH,
  layOutSystem,
  ROW,
  standingArmPath,
  type SystemFigure,
  trunkPath,
} from '../content/system-figure.ts';

/** Between a bead and its name. */
const LABEL_GAP = 15;
/** The press area of a name: from the edge of the names to the far side of its bead. */
const HIT_WIDTH = 198;
const HIT_OVER = 12;

export function figureOf(hub: HubIndex): SystemFigure {
  const names = [...new Set(hub.order.map(hub.groupOf))];
  return layOutSystem(names.map((name) => ({
    name,
    packages: hub.order.filter((id) => hub.groupOf(id) === name),
  })));
}

/** How many connections of the package run to each of the other groups. */
function trunksOf(hub: HubIndex, focus: string): Map<string, number> {
  const trunks = new Map<string, number>();
  for (const id of [...hub.packages.get(focus)!.uses, ...hub.usedBy(focus)]) {
    const group = hub.groupOf(id);
    if (group !== hub.groupOf(focus)) trunks.set(group, (trunks.get(group) ?? 0) + 1);
  }
  return trunks;
}

/** The wash behind a found name is as wide as the name, and only the browser can measure it. */
function fitToName(wash: SVGRectElement | null): void {
  const name = wash?.parentElement?.querySelector('text');
  if (!wash || !name) return;
  const { x, y, width, height } = name.getBBox();
  const box = { x: x - 5, y: y - 1.5, width: width + 10, height: height + 3 };
  for (const [key, value] of Object.entries(box)) wash.setAttribute(key, value.toFixed(1));
}

/** Bring a name into view that stands under the block of the chosen package. */
function reveal(name: Element): void {
  const { top, bottom } = name.getBoundingClientRect();
  const cover = name.closest('.hub-system')?.querySelector('.hub-chosen');
  const above = (cover?.getBoundingClientRect().bottom ?? 0) + 8;
  if (top < above) scrollBy(0, top - above);
  else if (bottom > innerHeight - 8) scrollBy(0, bottom - innerHeight + 8);
}

interface FigureProps {
  readonly hub: HubIndex;
  readonly figure: SystemFigure;
  /** The chosen package. */
  readonly focus: string;
  /** The packages that the search names. */
  readonly matches: readonly string[];
  /** Before the script runs each name is a link of its own, afterwards the figure is one stop. */
  readonly isReady: boolean;
  /** The element that says in words what the figure shows. */
  readonly describedBy: string;
  readonly look: (id: string) => void;
}

/** Eight bodies, and every package as a bead on its arm. The chosen one and its trunks are ink. */
export function Figure(props: FigureProps): VNode {
  const { hub, figure, focus, matches, isReady, describedBy, look } = props;
  const own = hub.groupOf(focus);
  const users = hub.usedBy(focus);
  const near = new Set([focus, ...hub.packages.get(focus)!.uses, ...users]);
  const ids = figure.columns.flat();

  const press = (event: TargetedMouseEvent<SVGAElement | HTMLAnchorElement>, id: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    // Enter on the chosen name follows its link. A press of the mouse only chooses.
    if (id === focus && !event.detail) return;
    event.preventDefault();
    look(id);
  };
  const move = (event: TargetedKeyboardEvent<SVGSVGElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const at = event.target instanceof Element && event.target.closest('[data-package]');
    const id = at && at.getAttribute('data-package');
    if (!id) return;
    const next = neighbour(figure, id, event.key);
    if (!next) return;
    event.preventDefault();
    look(next);
    const name = event.currentTarget.querySelector<SVGAElement>(`[data-package="${next}"]`)!;
    name.focus({ preventScroll: true });
    reveal(name);
  };

  return (
    <svg
      class='hub-figure'
      viewBox={`0 0 ${FIGURE_WIDTH} ${figure.height}`}
      role='group'
      aria-label='Packages in eight groups'
      aria-describedby={describedBy}
      onKeyDown={move}
    >
      <g class='hub-pale'>
        {ids.filter((id) => !near.has(id)).map((id) => (
          <path key={id} d={armPath(figure, id, false)} />
        ))}
      </g>
      {[...trunksOf(hub, focus)].map(([group, count]) => (
        <path key={group} data-trunk={group} d={trunkPath(figure, own, group, count)} />
      ))}
      {ids.filter((id) => near.has(id)).map((id) => (
        <path
          key={id}
          d={hub.groupOf(id) === own ? armPath(figure, id, true) : standingArmPath(figure, id)}
        />
      ))}
      {[...figure.bodies].map(([name, { x, y, r }]) => (
        <g key={name} class={name === own ? undefined : 'hub-pale'} data-body={name}>
          <circle cx={x} cy={y} r={r.toFixed(1)} />
          <text x={x} y={y + 5} text-anchor='middle'>{name}</text>
        </g>
      ))}
      {ids.map((id) => {
        const { x, y, side } = figure.places.get(id)!;
        const isFound = matches.includes(id);
        return (
          <a
            key={id}
            href={hub.packages.get(id)!.reference}
            data-package={id}
            data-near={near.has(id) || undefined}
            data-match={isFound || undefined}
            aria-current={id === focus ? 'true' : undefined}
            tabIndex={isReady && id !== focus ? -1 : undefined}
            onClick={(event) => press(event, id)}
          >
            <rect
              class='hub-hit'
              x={side > 0 ? x - HIT_OVER : x + HIT_OVER - HIT_WIDTH}
              y={y - ROW / 2}
              width={HIT_WIDTH}
              height={ROW}
            />
            {isFound && <rect class='hub-wash' rx='5' ref={fitToName} />}
            {id === focus && <circle class='hub-core' cx={x} cy={y} r='7' />}
            {users.includes(id) && id !== focus && (
              <circle class='hub-hole' cx={x} cy={y} r='3.3' />
            )}
            <text
              x={x + side * LABEL_GAP}
              y={y + 5}
              text-anchor={side < 0 ? 'end' : undefined}
            >
              {id}
            </text>
          </a>
        );
      })}
    </svg>
  );
}

/** The package that an arrow key leads to: up and down in a column, left and right across. */
export function neighbour(figure: SystemFigure, id: string, key: string): string | undefined {
  const at = figure.columns.findIndex((column) => column.includes(id));
  const column = figure.columns[at];
  if (key === 'ArrowUp') return column[column.indexOf(id) - 1];
  if (key === 'ArrowDown') return column[column.indexOf(id) + 1];
  if (key === 'Home') return column[0];
  if (key === 'End') return column.at(-1);
  const other = key === 'ArrowLeft' ? 0 : key === 'ArrowRight' ? 1 : at;
  if (other === at) return undefined;
  const { y } = figure.places.get(id)!;
  const away = (name: string) => Math.abs(figure.places.get(name)!.y - y);
  return figure.columns[other].toSorted((a, b) => away(a) - away(b))[0];
}

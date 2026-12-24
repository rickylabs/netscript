import { Icon, IconProvider } from '@netscript/fresh-ui/primitives';
import type { TargetedMouseEvent, VNode } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { DOCS_ICONS } from '../components/icons.ts';
import type { Explorer, PackageNode } from '../content/explorer-model.ts';
import { layOut, strand } from '../content/explorer-shapes.ts';

type Choose = (event: TargetedMouseEvent<SVGAElement | HTMLAnchorElement>, id: string) => void;

interface FigureProps {
  readonly id: string;
  /** The packages that use this one, and the packages that this one uses. */
  readonly sides: readonly [readonly PackageNode[], readonly PackageNode[]];
  readonly choose: Choose;
}

const FIRST = 'service';
/** The headings of the two sides, with and without packages. */
const HEADS = [['Used by', 'No package uses it'], ['Uses', 'Uses no other package']] as const;
const headOf = (side: 0 | 1, count: number) =>
  count ? `${HEADS[side][0]} ${count}` : HEADS[side][1];
const LABEL_GAP = 16;

/** The body in the middle, on its left what uses the package, on its right what the package uses. */
function Wide(
  { id, sides, choose, arm, from, width, name }: FigureProps & {
    arm: number;
    from: number;
    width: number;
    name: string;
  },
): VNode {
  const center = 470;
  const { height, middle, radius, body, sides: places } = layOut({
    center,
    arm,
    counts: [sides[0].length, sides[1].length],
  });
  return (
    <svg class={name} viewBox={`${from} 0 ${width} ${height}`} role='group' aria-label={id}>
      {places.flat().map(({ x, path }, i) => <path key={x + '-' + i} d={path} />)}
      <path d={body} />
      <circle class='explorer__core' cx={center} cy={middle} r='9' />
      <text class='explorer__self' x={center} y={middle - radius - 18} text-anchor='middle'>
        {id}
      </text>
      {([0, 1] as const).map((side) => {
        const sign = side ? 1 : -1;
        const anchor = side ? undefined : 'end';
        const list = sides[side];
        return (
          <g key={side}>
            <text
              class='explorer__head'
              x={center + sign * (arm + LABEL_GAP)}
              y={list.length ? places[side][0].y - 24 : middle + 5}
              text-anchor={anchor}
            >
              {headOf(side, list.length)}
            </text>
            {list.map((node, i) => {
              const { x, y } = places[side][i];
              return (
                <a
                  key={node.id}
                  href={node.reference}
                  onClick={(event) => choose(event, node.id)}
                >
                  <rect x={side ? x - 8 : x - 200} y={y - 12} width='208' height='24' />
                  <circle cx={x} cy={y} r='5' />
                  {!side && <circle class='explorer__hole' cx={x} cy={y} r='2.6' />}
                  <text x={x + sign * LABEL_GAP} y={y + 5} text-anchor={anchor}>{node.id}</text>
                </a>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

const ROW = 44;

/** On a phone the strand stands upright, and each package is a bead on it. */
function Tall({ id, sides, choose }: FigureProps): VNode {
  const [x, radius] = [16, 16];
  const label = x + 32;
  let y = radius * 2 + 16;
  // On a phone the packages that are needed stand first.
  const parts = ([1, 0] as const).map((side) => {
    const head = y + 20;
    y += 34;
    const rows = sides[side].map((node) => ({ node, y: (y += ROW) - ROW / 2 }));
    y += 18;
    return { side, head, rows };
  });
  const stops = parts.flatMap(({ rows }) => rows.map((row) => row.y));
  return (
    <svg
      class='explorer__tall'
      width='350'
      height={y - 18}
      viewBox={`0 0 350 ${y - 18}`}
      role='group'
      aria-label={id}
    >
      <path d={strand(x, radius, stops)} />
      <circle class='explorer__core' cx={x} cy={radius} r='6' />
      <text class='explorer__self' x={label} y={radius + 8}>{id}</text>
      {parts.map(({ side, head, rows }) => (
        <g key={side}>
          <text class='explorer__head' x={label} y={head}>{headOf(side, rows.length)}</text>
          {rows.map(({ node, y }) => (
            <a
              key={node.id}
              href={node.reference}
              onClick={(event) => choose(event, node.id)}
            >
              <rect x='0' y={y - ROW / 2} width='350' height={ROW} />
              {!side && <circle class='explorer__hole' cx={x} cy={y} r='3.2' />}
              <text x={label} y={y + 5.5}>{node.id}</text>
            </a>
          ))}
        </g>
      ))}
    </svg>
  );
}

/** One package at a time: what it is built on, and what is built on it. */
export default function SystemExplorer({ graph }: { graph: Explorer }): VNode {
  const [selected, select] = useState(FIRST);
  const root = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const packages = graph.flatMap((group) => group.packages);
  const byName = new Map(packages.map((node) => [node.id, node]));
  const node = byName.get(selected)!;
  const show = (id: string) => {
    if (id === selected) return;
    select(id);
    history.pushState(null, '', '#' + id);
  };
  const choose: Choose = (event, id) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    show(id);
    // The name that was pressed can leave the figure. The list of packages keeps the keyboard.
    if (!event.detail) picker.current?.focus({ preventScroll: true });
    if (root.current!.getBoundingClientRect().top < 0) root.current!.scrollIntoView();
  };
  useEffect(() => {
    const read = () => {
      const id = location.hash.slice(1);
      select(byName.has(id) ? id : FIRST);
    };
    read();
    addEventListener('popstate', read);
    return () => removeEventListener('popstate', read);
  }, []);
  const sides = [
    packages.filter(({ uses }) => uses.includes(selected))
      .sort((a, b) => a.id.localeCompare(b.id)),
    node.uses.map((id) => byName.get(id)!),
  ] as const;
  const figure = { id: node.id, sides, choose };
  return (
    <IconProvider iconSet={DOCS_ICONS}>
      <div class='explorer' ref={root}>
        <div class='explorer__figure'>
          <Wide {...figure} name='explorer__wide' arm={212} from={0} width={880} />
          <Wide {...figure} name='explorer__middle' arm={150} from={118} width={704} />
          <Tall {...figure} />
        </div>
        <section class='explorer__about' aria-label='Selected package'>
          <label class='docs-select js-only'>
            <select
              ref={picker}
              aria-label='Package'
              value={selected}
              onChange={(event) => show(event.currentTarget.value)}
            >
              {graph.map(({ name, packages }) => (
                <optgroup key={name} label={name}>
                  {packages.map(({ id }) => (
                    <option key={id} value={id}>{`@netscript/${id}`}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            <Icon name='chevron-down' size={18} />
          </label>
          <p aria-live='polite'>{node.summary}</p>
          <ul>
            {[
              {
                title: selected === 'bench' ? 'Benchmark tables' : 'Package reference',
                href: node.reference,
              },
              ...(node.guide ? [node.guide] : []),
            ].map(({ title, href }) => (
              <li key={title}>
                <a href={href}>
                  {title}
                  <Icon name='arrow-right' size={20} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <section class='explorer__every'>
        <h2 id='every-package'>Every package</h2>
        <div>
          {graph.map(({ name, packages }) => (
            <div key={name}>
              <h3>{name}</h3>
              <ul class='docs-strand'>
                {packages.map(({ id, reference }) => (
                  <li key={id}>
                    <a
                      href={reference}
                      aria-label={`@netscript/${id}`}
                      aria-current={id === selected ? 'true' : undefined}
                      onClick={(event) => choose(event, id)}
                    >
                      {id}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </IconProvider>
  );
}

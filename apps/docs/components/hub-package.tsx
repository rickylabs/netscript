import { Icon } from '@netscript/fresh-ui/primitives';
import type { TargetedMouseEvent, VNode } from 'preact';
import type { HubIndex } from '../client/hub-state.ts';
import type { SystemFigure } from '../content/system-figure.ts';
import { beadPath } from '../content/system-figure.ts';

/** The key of the two kinds of beads, with how many of each the chosen package has. */
export function Legend({ hub, id }: { hub: HubIndex; id: string }): VNode {
  return (
    <p class='hub-legend'>
      <span>Uses {hub.packages.get(id)!.uses.length}</span>
      <span>Used by {hub.usedBy(id).length}</span>
    </p>
  );
}

interface ChosenProps {
  readonly hub: HubIndex;
  readonly id: string;
  /** The area that filters the documentation. */
  readonly area?: string;
  /** The selected result stands above and has said what the package is. */
  readonly isSaid?: boolean;
  /** The pages that stand among the visible results. */
  readonly seen?: ReadonlySet<string>;
  readonly openArea: (area: string) => void;
  readonly closeArea: () => void;
}

/** What the chosen package is, where it is described, and the way to its area. */
export function Chosen(props: ChosenProps): VNode {
  const { hub, id, area, isSaid, seen, openArea, closeArea } = props;
  const node = hub.packages.get(id)!;
  const guides = ([['How-to', node.howTo], ['Explanation', node.explanation]] as const)
    .flatMap(([kind, link]) => link ? [{ kind, ...link }] : []);
  return (
    <div class='hub-chosen' data-said={isSaid || undefined}>
      <h3>
        <a href={node.reference}>@netscript/{id}</a>
      </h3>
      <p>{node.line}</p>
      {area
        ? <button type='button' class='hub-button' onClick={closeArea}>Show all areas</button>
        : (
          <button type='button' class='hub-button' onClick={() => openArea(node.area)}>
            Show {hub.areas.get(node.area)!.name} docs
          </button>
        )}
      {guides.length > 0 && (
        <nav aria-label={`Guides to ${id}`}>
          {guides.map(({ kind, name, href }) => (
            <a key={kind} href={href} class={seen?.has(hub.pathOf(href)) ? 'hub-seen' : undefined}>
              <small>{kind}</small> <span>{name}</span>
            </a>
          ))}
        </nav>
      )}
    </div>
  );
}

interface ListProps {
  readonly hub: HubIndex;
  readonly figure: SystemFigure;
  readonly focus: string;
  readonly matches: readonly string[];
  readonly isFiltered: boolean;
  readonly hasQuery: boolean;
  readonly openGroup?: string;
  readonly setOpenGroup: (name: string | undefined) => void;
  readonly look: (id: string) => void;
}

/** The order of the groups in the list, from the services to the operation of the system. */
const LIST_ORDER = [
  'Services',
  'Data',
  'Web',
  'Background',
  'Identity',
  'Messages',
  'AI',
  'Operations',
];
const LIST_BEAD = beadPath(22, 22, 3.6, { above: true, below: true });
const LAST_BEAD = beadPath(22, 22, 3.6, { above: true, below: false });

/** Where the figure has no room: what the package uses, what uses it, and the groups. */
export function PackageList(props: ListProps): VNode {
  const { hub, figure, focus, matches, isFiltered, hasQuery, openGroup, setOpenGroup, look } =
    props;
  const { uses } = hub.packages.get(focus)!;
  const users = hub.usedBy(focus);
  const choose = (event: TargetedMouseEvent<HTMLAnchorElement>, id: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    look(id);
  };
  const names = (ids: readonly string[]) => (
    <div>
      {ids.map((id) => (
        <a
          key={id}
          href={hub.packages.get(id)!.reference}
          onClick={(event) => choose(event, id)}
        >
          {id}
        </a>
      ))}
    </div>
  );
  return (
    <div class='hub-list'>
      <div class='hub-ties'>
        <h4>Uses {uses.length}</h4>
        {uses.length > 0 && names(uses)}
        {users.length
          ? (
            <details key={focus}>
              <summary>
                <h4>Used by {users.length}</h4>
                <Icon name='chevron-down' size={18} />
              </summary>
              {names(users)}
            </details>
          )
          : <h4 class='hub-users'>Used by 0</h4>}
      </div>
      <div class='hub-groups'>
        {LIST_ORDER.map((name) => {
          const ids = figure.columns.flat().filter((id) => hub.groupOf(id) === name);
          const found = ids.filter((id) => matches.includes(id)).length;
          const isOwn = hub.groupOf(focus) === name;
          const radius = Math.round(100 + ids.length * 8) / 10;
          return (
            <details
              key={name}
              open={openGroup === name}
              onToggle={({ currentTarget }) => {
                if (currentTarget.open) setOpenGroup(name);
                else if (openGroup === name) setOpenGroup(undefined);
              }}
            >
              <summary>
                <svg viewBox='0 0 44 52' width='44' height='52' aria-hidden='true'>
                  <path
                    class='hub-pale'
                    d={beadPath(22, 26, radius, { above: false, below: openGroup === name })}
                  />
                  {isOwn && <circle cx='22' cy='26' r={radius} />}
                  {isOwn && openGroup !== name && <circle cx='22' cy='26' r='5' class='hub-core' />}
                </svg>
                <h4>{name}</h4>
                <span data-found={found > 0 || undefined}>
                  {isFiltered && found
                    ? `${found} of ${ids.length}${hasQuery ? ' match' : ''}`
                    : ids.length}
                </span>
                <Icon name='chevron-down' size={18} />
              </summary>
              {ids.map((id, i) => (
                <a
                  key={id}
                  href={hub.packages.get(id)!.reference}
                  aria-current={id === focus ? 'true' : undefined}
                  data-match={matches.includes(id) || undefined}
                  onClick={(event) => choose(event, id)}
                >
                  <svg viewBox='0 0 44 44' width='44' height='44' aria-hidden='true'>
                    <path class='hub-pale' d={i < ids.length - 1 ? LIST_BEAD : LAST_BEAD} />
                    {id === focus && <circle cx='22' cy='22' r='7' class='hub-core' />}
                  </svg>
                  {matches.includes(id) ? <mark>{id}</mark> : id}
                </a>
              ))}
            </details>
          );
        })}
      </div>
    </div>
  );
}

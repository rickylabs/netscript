import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import {
  type HubIndex,
  type HubState,
  type KindGroup,
  marked,
  placeOfRow,
  type ResultRow,
  rowsShown,
  sentenceOf,
} from '../client/hub-state.ts';
import type { Hit } from '../client/rank.ts';
import { type Kind, kindTitle } from '../content/page-kind.ts';

/** A chosen kind shows this many rows at a time. */
const PAGE = 30;

const NOUNS: Readonly<Record<Kind, string>> = {
  Tutorials: 'tutorials',
  'How-to': 'how-to guides',
  Reference: 'references',
  Explanation: 'explanations',
};

function Marked({ text, query }: { text: string; query: string }): VNode {
  return (
    <>
      {marked(text, query).map(([part, isFound], i) =>
        isFound ? <mark key={i}>{part}</mark> : part
      )}
    </>
  );
}

export const rowId = (url: string): string => `hub-row-${url.replace(/[^\w-]+/g, '-')}`;

interface ResultsProps {
  readonly hub: HubIndex;
  readonly state: HubState;
  readonly groups: readonly KindGroup[];
  readonly pageOf: (hit: Hit) => Hit | undefined;
  /** How many times the reader has asked for more rows of the chosen kind. */
  readonly more: number;
  readonly showMore: () => void;
  readonly showKind: (kind: Kind) => void;
  readonly connect: (row: ResultRow) => void;
}

/** The results in groups by the kind of page. The selected row is the one that Enter opens. */
export function Results(props: ResultsProps): VNode {
  const { hub, state, groups, pageOf, more, showMore, showKind, connect } = props;
  const isOneKind = state.kind !== 'All';
  return (
    <div class='hub-results'>
      {groups.map(({ kind, rows }, i) => {
        const wide = isOneKind ? PAGE * (more + 1) : rowsShown(rows.length, !i);
        const slim = isOneKind ? wide : rowsShown(rows.length, !i, true);
        const isCut = rows.length > wide;
        const title = kindTitle(kind);
        return (
          <section key={kind}>
            <div class='hub-results__head'>
              <h3 id={`hub-kind-${kind}`}>{title}</h3>
              {!isOneKind && rows.length > slim && (
                <button
                  type='button'
                  class={isCut ? undefined : 'hub-phone'}
                  aria-label={`Show all ${rows.length} ${NOUNS[kind]}`}
                  onClick={() => showKind(kind)}
                >
                  Show all
                </button>
              )}
            </div>
            <div role='grid' id={`hub-grid-${kind}`} aria-labelledby={`hub-kind-${kind}`}>
              {rows.slice(0, wide).map((row, i) => (
                <Row
                  key={row.hit.url}
                  {...{ state, row, connect }}
                  place={placeOfRow(row, hub, pageOf(row.hit), state.area)}
                  isExtra={i >= slim}
                />
              ))}
            </div>
            {isOneKind && isCut && (
              <button type='button' class='hub-more' onClick={showMore}>
                Show {Math.min(PAGE, rows.length - wide)} more
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Row(
  { state, row, place, isExtra, connect }: {
    state: HubState;
    row: ResultRow;
    place: string;
    /** A phone has no room for this row. */
    isExtra: boolean;
    connect: (row: ResultRow) => void;
  },
): VNode {
  const { hit, package: node } = row;
  const isActive = hit.url === state.active;
  const isCode = Boolean(node) || hit.kind === 'Symbol' || hit.kind === 'Command' ||
    /^\/design-system\/components\/[^/]+\/$/.test(row.path) && hit.kind === 'Title';
  const text = node ? node.line : sentenceOf(hit);
  return (
    <div
      role='row'
      id={rowId(hit.url)}
      data-row={hit.url}
      data-package={node?.id}
      aria-selected={isActive}
      class={isExtra ? 'hub-row hub-row--extra' : 'hub-row'}
    >
      <div role='gridcell'>
        <a href={hit.url}>
          <b class={isCode ? 'hub-code' : undefined}>
            <Marked text={hit.name} query={state.query} />
          </b>
          {place && <small>{place}</small>}
          {isActive && <Icon name='corner-down-left' size={20} />}
          {text && <p>{node ? text : <Marked text={text} query={state.query} />}</p>}
        </a>
      </div>
      {node && (
        <div role='gridcell' class='hub-narrow'>
          <button
            type='button'
            class='hub-tie'
            onClick={() => connect(row)}
          >
            Show its connections
            <Icon name='arrow-down' size={18} />
          </button>
        </div>
      )}
    </div>
  );
}

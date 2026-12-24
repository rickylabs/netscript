import { Icon, IconProvider } from '@netscript/fresh-ui/primitives';
import type { TargetedKeyboardEvent, VNode } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import {
  FIRST,
  HubIndex,
  type HubState,
  isAtRest,
  KIND_CHOICES,
  type KindChoice,
  type KindGroup,
  rowsShown,
} from '../client/hub-state.ts';
import type { Hit } from '../client/rank.ts';
import { loadIndex, useSearch } from '../client/use-search.ts';
import { Figure, figureOf } from '../components/hub-figure.tsx';
import { Chosen, Legend, PackageList } from '../components/hub-package.tsx';
import { Paths } from '../components/hub-paths.tsx';
import { Results, rowId } from '../components/hub-results.tsx';
import { DOCS_ICONS } from '../components/icons.ts';
import type { HubModel } from '../content/hub-model.ts';

/** Between the header and the field after the page has moved. */
const FIELD_GAP = 16;

const behavior = (): ScrollBehavior =>
  matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
const barHeight = () => document.querySelector<HTMLElement>('.docs-bar')?.offsetHeight ?? 0;

/** Bring a part of the page under the header, and let the keyboard go on from there. */
function goTo(id: string): void {
  const target = document.getElementById(id);
  if (!target) return;
  target.scrollIntoView({ behavior: behavior() });
  target.focus({ preventScroll: true });
}

/** The search of the hub and its system view. Both show one state, so they answer each other. */
export default function Hub({ model }: { model: HubModel }): VNode {
  const hub = useMemo(() => new HubIndex(model), []);
  const figure = useMemo(() => figureOf(hub), []);
  const [state, send] = useReducer(hub.reduce, undefined, () => hub.rest());
  const [isReady, setReady] = useState(false);
  const [isLarge, setLarge] = useState(false);
  const [openGroup, setOpenGroup] = useState<string>();
  const [more, setMore] = useState(0);
  const field = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const tool = useRef<HTMLDivElement>(null);
  const { query, kind, area, focus, home, active } = state;
  const isResting = isAtRest(state);
  const hasQuery = Boolean(query.trim());

  const answer = useSearch({
    query,
    part: area ?? '',
    within: (hits) => hub.within(hits, area),
    isNeeded: isReady && !isResting,
  });
  const isAnswered = answer.query === query && answer.part === (area ?? '');
  useLayoutEffect(() => {
    if (isResting || !isAnswered) return;
    send({ type: 'answer', hits: answer.hits, isWhole: !answer.isLoading });
  }, [answer]);

  // The address restores the view. Without a script the page shows it at rest.
  useEffect(() => {
    send({ type: 'restore', state: hub.read(location.search) });
    setReady(true);
  }, []);
  useEffect(() => {
    const address = hub.write(state);
    if (isReady && address !== location.search) {
      history.replaceState(history.state, '', location.pathname + address);
    }
  }, [isReady, query, area, focus, home]);

  // The header has no search of its own while the field is in view.
  useEffect(() => {
    const root = document.documentElement;
    const observer = new IntersectionObserver((entries) => {
      root.toggleAttribute('data-hub-left', !entries.at(-1)!.isIntersecting);
    }, { rootMargin: `-${barHeight()}px 0px 0px` });
    observer.observe(field.current!);
    const open = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;
      if (root.hasAttribute('data-hub-left') || document.querySelector('dialog[open]')) return;
      const target = event.target instanceof HTMLElement ? event.target : undefined;
      const isWriting = target?.matches('input, textarea, select') || target?.isContentEditable;
      const hasCommand = event.ctrlKey || event.metaKey;
      const isOpen = hasCommand ? event.key.toLowerCase() === 'k' : event.key === '/' && !isWriting;
      if (!isOpen) return;
      event.preventDefault();
      input.current!.focus();
      input.current!.select();
    };
    // It runs before the one of the search dialog, which leaves a prevented key alone.
    document.addEventListener('keydown', open, true);
    document.addEventListener('click', copyCommand);
    return () => {
      observer.disconnect();
      document.removeEventListener('keydown', open, true);
      document.removeEventListener('click', copyCommand);
    };
  }, []);

  // In the list the group of the chosen package opens with the answer and closes at rest.
  useEffect(() => {
    setOpenGroup(isResting ? undefined : hub.groupOf(focus));
  }, [isResting, focus]);
  useEffect(() => setMore(0), [query, area, kind]);

  const groups = useMemo(() => hub.shownGroups(state), [state.hits, query, area, kind]);
  const counts = useMemo(() => hub.countsOf(state), [state.hits]);
  const matches = useMemo(() => hub.matchesOf(state), [state.hits, query, area]);
  const pages = useMemo(
    () => new Map(answer.index.filter((h) => h.kind === 'Title').map((h) => [h.url, h])),
    [answer.index],
  );
  const pageOf = (hit: Hit) => pages.get(hit.url.split('#')[0]);
  const isLoading = !isResting && (!isAnswered || answer.isLoading) && !state.hits.length;
  const isEmpty = !isResting && !isLoading && !groups.length;
  const activeRow = active ? rowId(active) : undefined;
  const node = hub.packages.get(focus)!;

  /** The page moves once, and only when the answer would be hidden. */
  const showField = () => {
    const top = field.current!.getBoundingClientRect().top;
    const isWhole = tool.current!.getBoundingClientRect().bottom <= innerHeight;
    if (isWhole && top >= barHeight()) return;
    scrollTo({ top: scrollY + top - barHeight() - FIELD_GAP, behavior: behavior() });
  };
  const write = (query: string) => {
    if (isResting && query.trim()) showField();
    send({ type: 'write', query });
  };
  const leaveLarge = () => {
    const dialog = document.querySelector<HTMLDialogElement>('dialog.hub-large');
    if (dialog) {
      dialog.close();
      document.getElementById('hub-results')!.focus({ preventScroll: true });
    }
    setLarge(false);
  };
  const openArea = (area: string) => {
    leaveLarge();
    showField();
    send({ type: 'open area', area });
  };
  const back = () => {
    send({ type: 'back' });
    input.current!.focus({ preventScroll: true });
  };
  const press = (event: TargetedKeyboardEvent<HTMLInputElement>) => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !isResting) {
      event.preventDefault();
      send({ type: 'back' });
    } else if (event.key === 'Enter' && activeRow) {
      event.preventDefault();
      document.querySelector<HTMLAnchorElement>(`#${activeRow} a`)?.click();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      // A phone shows fewer rows, so the next row is the next visible one.
      const rows = Array.from(tool.current!.querySelectorAll<HTMLElement>('[data-row]'))
        .filter((row) => row.offsetParent);
      if (!rows.length) return;
      event.preventDefault();
      const at = rows.findIndex((row) => row.dataset.row === active);
      const next = rows[at + (event.key === 'ArrowDown' ? 1 : -1)] ?? (at < 0 && rows[0]);
      if (!next) return;
      send({ type: 'select', url: next.dataset.row! });
      next.scrollIntoView({ block: 'nearest' });
    }
  };
  const chosen = {
    hub,
    id: focus,
    area,
    openArea,
    closeArea: () => {
      leaveLarge();
      send({ type: 'close area' });
    },
  };
  const drawing = {
    hub,
    figure,
    focus,
    matches,
    isReady,
    look: (id: string) => send({ type: 'look', id }),
  };
  const count = (
    <>
      <mark>{matches.length} of {hub.order.length}</mark> packages
      {hasQuery && (matches.length === 1 ? ' matches' : ' match')}
    </>
  );
  const everyPackage = (
    <>
      {hub.order.length} packages <span class='hub-spare'>in {figure.bodies.size} groups</span>
    </>
  );
  const reset = (
    <button
      type='button'
      class='hub-quiet'
      aria-disabled={focus === home}
      onClick={() => focus !== home && send({ type: 'reset' })}
    >
      Reset view
    </button>
  );
  const suggestions = (
    <div class='hub-tries'>
      {!isEmpty && <span>Try</span>}
      {model.suggestions.map((text) => (
        <button
          key={text}
          type='button'
          onClick={() => {
            write(text);
            input.current!.focus({ preventScroll: true });
          }}
        >
          {text}
        </button>
      ))}
    </div>
  );

  return (
    <IconProvider iconSet={DOCS_ICONS}>
      <div class='hub-seek' ref={field} role='search' data-on={hasQuery || undefined}>
        <Icon name='search' size={22} />
        {area && (
          <button
            type='button'
            class='hub-token'
            aria-label={`Search in all areas, not only in ${hub.areas.get(area)!.name}`}
            onClick={() => {
              send({ type: 'close area' });
              input.current!.focus({ preventScroll: true });
            }}
          >
            <span>{hub.areas.get(area)!.name}</span>
            <Icon name='x' size={18} />
          </button>
        )}
        <label>
          <input
            ref={input}
            type='text'
            role='combobox'
            aria-label={area ? 'Search in this area' : 'Search the documentation'}
            aria-autocomplete='list'
            aria-haspopup='grid'
            aria-expanded={!isResting && groups.length > 0}
            aria-controls={groups.map(({ kind }) => `hub-grid-${kind}`).join(' ') || undefined}
            aria-activedescendant={activeRow}
            autocomplete='off'
            autocapitalize='off'
            spellcheck={false}
            enterkeyhint='go'
            value={query}
            onFocus={() => loadIndex().catch(() => {})}
            onInput={(event) => write(event.currentTarget.value)}
            onKeyDown={press}
          />
          {!query && (
            <span aria-hidden='true'>
              <span class='hub-long'>
                {area ? 'Search in this area' : 'Search pages, headings, symbols and commands'}
              </span>
              <span class='hub-short'>{area ? 'Search' : 'Search the documentation'}</span>
            </span>
          )}
        </label>
        <div class='hub-seek__keys'>
          {hasQuery
            ? (
              <>
                <kbd>Esc</kbd>
                <button
                  type='button'
                  class='docs-round'
                  aria-label='Clear the search'
                  onClick={back}
                >
                  <Icon name='x' size={22} />
                </button>
              </>
            )
            : (
              <>
                <kbd>/</kbd>
                <kbd>Ctrl K</kbd>
              </>
            )}
        </div>
      </div>
      <div class='hub-narrowing'>
        <div
          class='hub-kinds'
          role='group'
          aria-label='Find in'
          data-count={!isResting || undefined}
        >
          <span aria-hidden='true'>Find in</span>
          {KIND_CHOICES.map((choice) => (
            <button
              key={choice}
              type='button'
              aria-pressed={kind === choice}
              aria-disabled={!isResting && !isLoading && !counts[choice] ? 'true' : undefined}
              onClick={() => {
                if (isResting || counts[choice]) send({ type: 'kind', kind: choice });
              }}
            >
              {choice}
              {!isResting && !isLoading && <span>{counts[choice]}</span>}
            </button>
          ))}
        </div>
        {isResting && suggestions}
      </div>
      {!isResting && (
        <button type='button' class='hub-jump' onClick={() => goTo('hub-system')}>
          <span>{count}</span>
          <b>
            System view
            <Icon name='arrow-down' size={18} />
          </b>
        </button>
      )}
      <p class='docs-sr' role='status'>
        {isResting || isLoading
          ? ''
          : isEmpty && answer.hasFailed
          ? 'The search could not load. Check the connection and type again.'
          : `${counts.All} results. ${matches.length} of ${hub.order.length} packages. ` +
            `${focus} uses ${node.uses.length} and is used by ${hub.usedBy(focus).length}.`}
      </p>

      <div class='hub-tool' ref={tool}>
        <section class='hub-lead'>
          <div class='hub-head2'>
            <h2 id='hub-results' tabIndex={-1}>
              {isResting ? 'Starting paths' : hasQuery ? 'Results' : 'Pages'}
            </h2>
          </div>
          {isResting && <Paths paths={model.paths} />}
          {groups.length > 0 && !isResting && (
            <Results
              {...{ hub, state, groups, pageOf, more }}
              showMore={() => setMore(more + 1)}
              showKind={(kind) => send({ type: 'kind', kind })}
              connect={({ hit }) => {
                send({ type: 'select', url: hit.url });
                goTo('hub-system');
              }}
            />
          )}
          {isEmpty && (
            <div class='hub-empty'>
              <p>
                {answer.hasFailed
                  ? 'The search could not load. Check the connection and type again.'
                  : 'No page, heading, symbol or command has this name. Try a shorter word, or ' +
                    'one of these.'}
              </p>
              {!answer.hasFailed && suggestions}
            </div>
          )}
          {activeRow && !isResting && (
            <p class='hub-keys' aria-hidden='true'>
              <span>
                <Icon name='arrow-up' size={18} />
                <Icon name='arrow-down' size={18} />Move
              </span>
              <span>
                <Icon name='corner-down-left' size={18} />Open
              </span>
            </p>
          )}
        </section>

        <section class='hub-system'>
          <div class='hub-head2'>
            <h2 id='hub-system' tabIndex={-1}>System view</h2>
            <Legend hub={hub} id={focus} />
            <div class='hub-side'>
              <p class={isResting ? undefined : 'hub-count'}>{isResting ? everyPackage : count}</p>
              {!isResting && (
                <button
                  type='button'
                  class='hub-quiet hub-narrow'
                  onClick={() => goTo('hub-results')}
                >
                  <Icon name='arrow-up' size={18} />
                  Back to results
                </button>
              )}
              {reset}
              <button type='button' class='hub-quiet hub-full' onClick={() => setLarge(true)}>
                <Icon name='expand' size={18} />
                Full view
              </button>
            </div>
          </div>
          <Chosen
            {...chosen}
            isSaid={Boolean(active) && hub.pathOf(active!) === hub.pathOf(node.reference)}
            seen={seenPages(groups, state, more)}
          />
          <div class='hub-drawing'>
            <Figure {...drawing} describedBy='hub-ties' />
            <p class='docs-sr' id='hub-ties'>
              {focus} uses {node.uses.join(', ') || 'no other package'}. It is used by{' '}
              {hub.usedBy(focus).join(', ') || 'no other package'}.
            </p>
          </div>
          <PackageList
            {...drawing}
            {...{ hasQuery, openGroup, setOpenGroup }}
            isFiltered={!isResting}
            look={(id) => {
              send({ type: 'look', id });
              goTo('hub-system');
            }}
          />
          <a
            class='hub-all hub-narrow'
            href={`${model.mount}explore/${focus === FIRST ? '' : `#${focus}`}`}
          >
            Open in the System Explorer
            <Icon name='arrow-right' size={18} />
          </a>
        </section>
      </div>

      {isLarge && (
        <dialog
          class='hub-large'
          aria-labelledby='hub-large'
          ref={(dialog) => {
            if (dialog && !dialog.open) dialog.showModal();
          }}
          onClose={() => setLarge(false)}
        >
          <div class='hub-large__side'>
            <h2 id='hub-large'>System view</h2>
            {reset}
            <p class='hub-count'>{isResting ? everyPackage : count}</p>
            <Legend hub={hub} id={focus} />
            <Chosen {...chosen} />
          </div>
          <button
            type='button'
            class='hub-quiet hub-large__close'
            autoFocus
            onClick={(event) => event.currentTarget.closest('dialog')!.close()}
          >
            <kbd>Esc</kbd>
            Close
            <Icon name='x' size={18} />
          </button>
          <Figure {...drawing} describedBy='hub-ties-large' />
          <p class='docs-sr' id='hub-ties-large'>
            {focus} uses {node.uses.join(', ') || 'no other package'}. It is used by{' '}
            {hub.usedBy(focus).join(', ') || 'no other package'}.
          </p>
        </dialog>
      )}
    </IconProvider>
  );
}

/** The pages among the visible results. The block of the package does not name them again. */
function seenPages(
  groups: readonly KindGroup[],
  { kind }: { readonly kind: KindChoice } & HubState,
  more: number,
): ReadonlySet<string> {
  return new Set(
    groups.flatMap(({ rows }, i) =>
      rows.slice(0, kind === 'All' ? rowsShown(rows.length, !i) : 30 * (more + 1))
        .filter(({ hit }) => hit.kind !== 'Heading' && hit.kind !== 'Symbol')
        .map(({ path }) => path)
    ),
  );
}

/** Copy the command beside a button, and say so for a moment. */
async function copyCommand(event: MouseEvent): Promise<void> {
  const button = event.target instanceof Element &&
    event.target.closest<HTMLButtonElement>('[data-hub-copy]');
  if (!button) return;
  try {
    await navigator.clipboard.writeText(button.dataset.hubCopy!);
  } catch {
    return;
  }
  const status = button.querySelector('[role=status]')!;
  button.dataset.copied = '';
  status.textContent = 'Copied';
  setTimeout(() => {
    delete button.dataset.copied;
    status.textContent = '';
  }, 2000);
}

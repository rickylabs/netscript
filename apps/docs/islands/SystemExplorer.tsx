import { useEffect, useRef, useState } from 'preact/hooks';
import { Atlas, Focused, Glyph, Switch } from '../components/explorer.tsx';
import { Guidance } from '../components/explorer-guidance.tsx';
import {
  type Arc,
  type Boundary,
  type Entity,
  type Explorer,
  guideUrl,
  layers,
  queries,
  readIndex,
  type Relation,
  short,
} from '../content/explorer-model.ts';

const scales = { path: 'Focused path', map: 'System map', network: 'Network graph' };
type Scale = keyof typeof scales;
const views = { system: 'System', mcp: 'MCP guidance' };
const modes = { inside: 'Inside the web app', separate: 'Separate' };
const edgeId = (e: Boundary | Arc) => e.from + '-' + e.to;
const key = (e: Entity) =>
  e.owner + '/' + e.title + '/' + (e.subpath ?? (e.kind === 'Guide' ? e.href : ''));
const policies: Record<string, string> = {
  service:
    'defineService requires a ServiceAuthPolicy. Protected operations fail closed. An absent session returns 401. A missing role returns 403.',
  'plugin-workers':
    'Deno, Python, .NET, shell, PowerShell, cmd and custom executables run on the worker host. Deno defaults to --allow-all without explicit permissions. Other runtimes inherit OS permissions. The executor passes TRACEPARENT and TRACESTATE to the child.',
  ai:
    'Your application should check permission before a tool runs. A resumed chat reads the stored projection and follows the live stream.',
  sdk:
    'The client sends a request over HTTP or dispatches it in process. In-process calls refuse redirects.',
  'directory-ldap':
    'Use Active Directory or Samba AD over TLS. Disabled accounts fail the membership check.',
};
function Neighbors({ ids, unit }: { ids: string[]; unit: (id: string) => preact.VNode }) {
  const [all, showAll] = useState(false);
  if (!ids.length) return <dd>None</dd>;
  return (
    <dd>
      {(all ? ids : ids.slice(0, 3)).map(unit)}
      {ids.length > 3 && (
        <button type='button' aria-expanded={all} onClick={() => showAll(!all)}>
          {all ? 'Show less' : '+' + (ids.length - 3) + ' more'}
        </button>
      )}
    </dd>
  );
}

export default function SystemExplorer({ graph: g }: { graph: Explorer }): preact.VNode {
  const [url, update] = useState(new URLSearchParams());
  const [limit, more] = useState(30);
  const [compact, setCompact] = useState(false);
  const [shortcut, setShortcut] = useState('Ctrl K');
  const [ready, setReady] = useState(false);
  const [search, find] = useState(''),
    [cursor, move] = useState(0),
    [index, setIndex] = useState<Entity[]>(),
    [error, fail] = useState(false);
  const [copied, notice] = useState(''),
    [second, expand] = useState(false),
    [enabled, setLayers] = useState<Relation[]>([layers[0], layers[2]]);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  function load() {
    if (index || pending.current) return;
    pending.current = true;
    fail(false);
    fetch(g.base + 'explore/graph-index.json').then((r) => r.json()).then(readIndex).then(setIndex)
      .catch(() => fail(true)).finally(() => pending.current = false);
  }
  useEffect(() => {
    const read = () => {
      update(new URLSearchParams(location.search));
      setReady(true);
    };
    read();
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setShortcut('⌘K');
    const phone = matchMedia('(max-width: 800px)');
    const resize = () => setCompact(phone.matches);
    resize();
    phone.addEventListener('change', resize);
    const keyboard = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && input.current) {
        e.preventDefault();
        input.current.focus();
        input.current.select();
      }
      if (e.key === 'Escape') {
        find('');
        notice('');
      }
    };
    addEventListener('popstate', read);
    addEventListener('keydown', keyboard, true);
    return () => {
      phone.removeEventListener('change', resize);
      removeEventListener('popstate', read);
      removeEventListener('keydown', keyboard, true);
    };
  }, []);
  const path = g.paths.find((p) => p.id === url.get('path')) ?? g.paths[0];
  const view = url.get('view') === 'mcp' ? 'mcp' : 'system';
  const scale: Scale = url.get('scale') === 'map'
    ? 'map'
    : url.get('scale') === 'network'
    ? 'network'
    : 'path';
  const separate = url.get('placement') === 'separate', placement = path === g.paths[0];
  const optional = ['telemetry', 'plugin-auth'];
  const requested = url.getAll('show').flatMap((v) => v.split(','));
  const show = optional.filter((id) => requested.includes(id));
  function reveal(node: string) {
    return optional.filter((id) => id === node || show.includes(id)).join(',');
  }
  const steps = path.nodes.filter((n) =>
    !placement || !optional.includes(n.id) || show.includes(n.id)
  );
  const step = (id: string) => steps.find((n) => n.id === id);
  const edges = path.edges.filter((e) => step(e.from) && step(e.to));
  const edge = edges.find((e) => edgeId(e) === url.get('edge')) ??
    (!url.has('node') && placement && scale !== 'map' ? edges[2] : undefined);
  const node = url.get('node') || edge?.to || path.primary;
  const module = (id: string) => g.modules.find((m) => m.id === id);
  const m = module(step(node)?.owner ?? node) ?? module(path.primary)!;
  const catalog = index ?? [...g.modules.flatMap((m) => m.highlights), ...g.shortcuts ?? []];
  const entityKey = url.get('entity');
  const entity = entityKey ? catalog.find((e) => key(e) === entityKey) : undefined;
  const arc = g.arcs.find((a) => edgeId(a) === url.get('arc') && a.kind === url.get('kind'));
  useEffect(() => {
    if (url.has('entity') || url.has('node')) load();
  }, [url]);
  function set(next: Record<string, string>) {
    const params = new URLSearchParams({
      view,
      scale,
      path: path.id,
      ...Object.fromEntries(url),
      show: show.join(','),
      ...next,
    });
    for (const [k, v] of [...params]) if (!v) params.delete(k);
    history.pushState(null, '', '?' + params);
    update(params);
    find('');
    notice('');
    expand(false);
    more(30);
  }
  const clear = { edge: '', entity: '', arc: '', kind: '' };
  function pick(id: string, e?: Entity) {
    const suggested = g.paths.find((p) => p.nodes.some((n) => n.id === id));
    if (e?.kind === 'Method / Symbol' || e?.kind === 'Guide') {
      const layer = e.kind === 'Guide' ? 'Doc links' : 'Package imports';
      if (!enabled.includes(layer)) setLayers([...enabled, layer]);
    }
    const nextScale = scale === 'path' && !step(id) && !suggested ? 'network' : scale;
    set({
      ...clear,
      view: 'system',
      node: id,
      scale: nextScale,
      path: scale === 'path' && !step(id) && suggested ? suggested.id : path.id,
      show: reveal(id),
      entity: e ? key(e) : '',
    });
  }
  const inspect = (e: Boundary) => set({ ...clear, node: e.to, edge: edgeId(e) });
  const scenario = (id: string) => set({ ...clear, path: id, node: '', show: '' });
  const guide = guideUrl(g.legacy, path.guide);
  const guideTitle = g.shortcuts?.find((item) => item.href === guide)?.title ?? path.title;
  const matching = catalog.filter((e) => e.owner === m.id || e.consumers?.includes(m.id));
  const specials = matching.filter((e) => e.kind === 'Contribution' && e.owner === m.id);
  const commands = matching.filter((e) =>
    e.kind === 'CLI command' &&
    (!entity || entity.kind !== 'Guide' || entity.related?.includes(e.title))
  );
  const guides = catalog.filter((e) =>
    e.kind === 'Guide' &&
    (entity
      ? e.related?.includes(entity.title) || entity.related?.includes(e.title)
      : matching.includes(e))
  );
  const documented = entity?.kind === 'Guide'
    ? matching.filter((e) => e.kind === 'Method / Symbol' && entity.related?.includes(e.title))
    : [];
  const symbols = matching.filter((e) =>
    e.owner === m.id && ['Method / Symbol', 'Subpath'].includes(e.kind)
  );
  const unit = (id: string) => (
    <button key={id} type='button' onClick={() => pick(id)}>{short(id)}</button>
  );
  const row = (e: Entity) => (
    <button
      key={key(e)}
      type='button'
      class='row'
      onClick={() => pick(e.owner, e)}
    >
      {e.title}
      <small>{e.subpath ?? ' →'}</small>
    </button>
  );
  const group = (title: string, items: Entity[]) =>
    items.length > 0 && (
      <details>
        <summary>{title} ({items.length})</summary>
        {items.slice(0, limit).map(row)}
        {items.length > limit && (
          <button type='button' onClick={() => more(limit + 30)}>Show more</button>
        )}
      </details>
    );
  const focus = () => {
    const target = g.paths.find((p) => p.primary === m.id) ??
      g.paths.find((p) => p.nodes.some((n) => n.owner === m.id));
    if (target) {
      set({
        ...clear,
        scale: 'path',
        path: target.id,
        node: target.nodes.find((n) => n.owner === m.id)!.id,
        show: reveal(m.id),
      });
    } else {
      setLayers(['Package imports']);
      set({ ...clear, scale: 'network', node: m.id });
    }
  };
  const route = entity ? [m.id, ...entity.consumers ?? []] : path.route;
  const from = edge && step(edge.from)!, to = edge && step(edge.to)!;
  const nodeTitle = entity?.title ?? (scale === 'path' ? step(node)?.title : undefined) ??
    short(m.id);
  const summary = edge ? from!.title + ' → ' + to!.title : nodeTitle;
  const call = edge?.verb === 'calls';
  const neighbors = g.modules.filter((a) => a.imports.includes(m.id));
  const near = new Set([...m.imports, ...neighbors.map((n) => n.id)]);
  const extra = g.modules.filter((a) =>
    !near.has(a.id) && a.id !== m.id &&
    (a.imports.some((id) => near.has(id)) ||
      g.modules.some((b) => near.has(b.id) && b.imports.includes(a.id)))
  );
  const related: { title: string; id: string; verb: string; item?: Entity }[] = entity
    ? [
      ...(entity.consumers ?? []).map((id) => ({
        title: id,
        id,
        verb: entity.kind === 'CLI command'
          ? (/ add$| new$/.test(entity.title) ? 'scaffolds' : 'operates on')
          : entity.kind === 'Guide'
          ? 'documents'
          : entity.kind === 'Contribution'
          ? 'contributes to'
          : 'imported by',
      })),
      ...documented.slice(0, 2).map((e) => ({
        title: e.title,
        id: e.owner,
        verb: 'documents',
        item: e,
      })),
      ...commands.filter((e) => e !== entity).slice(0, 2).map((e) => ({
        title: e.title,
        id: e.owner,
        verb: 'CLI command',
        item: e,
      })),
      ...guides.slice(0, 2).map((e) => ({
        title: e.title,
        id: e.owner,
        verb: 'documents',
        item: e,
      })),
    ]
    : [];
  async function copy() {
    try {
      await navigator.clipboard.writeText(location.href);
      notice('Copied');
    } catch {
      const field = document.createElement('textarea');
      field.value = location.href;
      document.body.append(field);
      field.select();
      try {
        if (!document.execCommand('copy')) throw Error();
        notice('Copied');
      } catch {
        prompt('Copy link', location.href);
      } finally {
        field.remove();
      }
    }
  }
  const copyButton = (
    <button type='button' class='copy docs-raised' onClick={copy}>
      <Glyph name='link' />
      {copied || 'Copy link'}
    </button>
  );
  const term = search.trim().toLowerCase();
  const hits = term
    ? catalog.filter((e) =>
      (e.title + ' @netscript/' + e.owner + ' ' + (e.subpath ?? '')).toLowerCase()
        .includes(term)
    )
    : [];
  const relevance = (e: Entity) =>
    e.title.toLowerCase() === term
      ? 3
      : e.title.toLowerCase().startsWith(term)
      ? 2
      : e.title.toLowerCase().includes(term)
      ? 1
      : 0;
  const results = term
    ? [
      ...g.paths.filter((p) => p.title.toLowerCase().includes(term)).map((p) => ({
        title: p.title,
        kind: 'Scenario',
        select: () => scenario(p.id),
      })),
      ...g.modules.filter((a) => a.name.includes(term)).map((a) => ({
        title: a.name,
        kind: a.plugin ? 'Plugin' : 'Package',
        select: () => pick(a.id),
      })),
      ...hits.sort((a, b) => relevance(b) - relevance(a)).slice(0, 24).map((e) => ({
        title: e.title,
        kind: e.kind + ' / ' + e.owner + ' ' + (e.subpath ?? ''),
        select: () => pick(e.owner, e),
      })),
    ].slice(0, 25)
    : [];
  const toggle = (k: Relation) =>
    setLayers(enabled.includes(k) ? enabled.filter((l) => l !== k) : [...enabled, k]);
  return (
    <div
      class='explorer'
      data-status='ready'
      data-hydrated={ready || undefined}
      onKeyDown={(e) => {
        if (
          !e.key.startsWith('Arrow') || (e.target as Element).closest('input,select,textarea')
        ) return;
        const parent = (e.target as Element).closest('[role=group],svg,.inspector,.rail,.ranking');
        if (!parent) return;
        const items = Array.from(parent.querySelectorAll<HTMLElement>('button,[role=button],a'))
          .filter((el) => el.getClientRects().length);
        const i = items.indexOf(e.target as HTMLElement);
        if (i < 0) return;
        e.preventDefault();
        items[
          (i + items.length + (['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : -1)) % items.length
        ].focus();
      }}
    >
      <div class='heading'>
        <article>
          <h1>System explorer</h1>
        </article>
        <Switch items={views} value={view} change={(v) => set({ view: v })} label='Explorer view' />
      </div>
      {view === 'mcp'
        ? (
          <Guidance
            graph={g}
            query={(url.get('q') || queries[0]).slice(0, 500)}
            run={(q) => set({ q })}
            list={url.get('mode') === 'list'}
            setList={(list) => set({ mode: list ? 'list' : 'graph' })}
            copy={copyButton}
            lookup={(id) => {
              pick(id);
              load();
            }}
          />
        )
        : (
          <>
            <div
              class='finder'
              onFocusOut={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) find('');
              }}
            >
              <Glyph name='search' />
              <input
                ref={input}
                role='combobox'
                aria-autocomplete='list'
                aria-expanded={results.length > 0}
                aria-controls={results.length ? 'explorer-options' : undefined}
                aria-activedescendant={results[cursor] ? 'hit' + cursor : undefined}
                aria-label='Find a package, operation, command or guide'
                placeholder={compact
                  ? 'Find a package or guide…'
                  : 'Find a package, operation, command or guide…'}
                value={search}
                onFocus={load}
                onInput={(e) => {
                  find(e.currentTarget.value);
                  move(0);
                  load();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') results[cursor]?.select();
                  if (['ArrowUp', 'ArrowDown'].includes(e.key) && results.length) {
                    e.preventDefault();
                    const i = (cursor + results.length + (e.key === 'ArrowDown' ? 1 : -1)) %
                      results.length;
                    move(i);
                    document.getElementById('hit' + i)?.scrollIntoView({ block: 'nearest' });
                  }
                }}
              />
              <kbd>{shortcut}</kbd>
              {term && (
                <div
                  class='results'
                  id='explorer-options'
                  role={results.length ? 'listbox' : 'status'}
                  aria-label='Search results'
                >
                  {results.map((r, i) => (
                    <button
                      key={i}
                      type='button'
                      id={'hit' + i}
                      class={cursor === i ? 'row docs-raised' : 'row'}
                      tabIndex={-1}
                      role='option'
                      aria-selected={cursor === i}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={r.select}
                    >
                      {r.title}
                      <small>{r.kind}</small>
                    </button>
                  ))}
                  {!results.length && (error
                    ? 'Could not load search. Type to retry.'
                    : index
                    ? 'No matches'
                    : 'Loading symbols…')}
                </div>
              )}
            </div>
            <div class='controls'>
              <Switch
                items={scales}
                value={scale}
                change={(k) => {
                  if (k === 'path' && !step(node)) {
                    const target = g.paths.find((p) => p.nodes.some((n) => n.id === m.id));
                    set({
                      ...clear,
                      scale: k,
                      path: target?.id ?? path.id,
                      node: target ? m.id : path.primary,
                      show: reveal(m.id),
                    });
                  } else set({ scale: k });
                }}
                label='Scale'
              />
              <div class='scenario'>
                <select
                  aria-label='Scenario'
                  value={path.id}
                  onChange={(e) => scenario(e.currentTarget.value)}
                >
                  {g.paths.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>
                <svg class='glyph' width='18' height='18' aria-hidden='true'>
                  <path d='m4 7 5 5 5-5' fill='none' stroke='currentColor' stroke-width='1.5' />
                </svg>
              </div>
              {scale === 'network' && path.id !== 'polyglot-task' && (
                <button
                  type='button'
                  class='suggest'
                  onClick={() => scenario('polyglot-task')}
                >
                  Polyglot task →
                </button>
              )}
              {placement && (
                <Switch
                  items={modes}
                  label='Placement'
                  value={separate ? 'separate' : 'inside'}
                  change={(placement) => set({ placement })}
                />
              )}
              {copyButton}
            </div>
            <span class='docs-sr' aria-live='polite'>
              {results[cursor]?.title ?? summary} {copied}
            </span>
            <div class='columns'>
              <div>
                {entity && (
                  <div class='panel satellites'>
                    <button type='button' onClick={() => pick(m.id)}>{m.name}</button>
                    <b>
                      {({
                        'Method / Symbol': 'exports',
                        'CLI command': 'defines',
                        Contribution: 'contributes',
                        Guide: 'documented in',
                        Subpath: 'exports',
                      })[entity.kind]} → {entity.title}
                    </b>
                    {related.slice(0, 8).map((a) => (
                      <button
                        key={a.title}
                        type='button'
                        onClick={() => pick(a.id, a.item)}
                      >
                        {a.verb} {a.title}
                      </button>
                    ))}
                  </div>
                )}
                {scale === 'path' && step(node)
                  ? (
                    <Focused
                      path={path}
                      steps={steps}
                      edges={edges}
                      selected={node}
                      edge={edge}
                      pick={(s) => pick(s.id)}
                      inspect={inspect}
                      separate={separate}
                      show={show}
                      toggle={(k) =>
                        set({
                          ...clear,
                          node: path.primary,
                          show: (show.includes(k) ? show.filter((s) => s !== k) : [...show, k])
                            .join(','),
                        })}
                    />
                  )
                  : (
                    <Atlas
                      graph={g}
                      network={scale !== 'map'}
                      route={route}
                      scenario={path.id}
                      entity={entity}
                      selected={m.id}
                      pick={pick}
                      inspect={(a) => {
                        const local = edges.find((e) =>
                          edgeId(e) === edgeId(a) && a.kind === 'Runtime calls'
                        );
                        if (local) inspect(local);
                        else set({ ...clear, node: a.to, arc: edgeId(a), kind: a.kind });
                      }}
                      enabled={enabled}
                      toggle={toggle}
                      second={second}
                      separate={separate}
                    />
                  )}
              </div>
              <div>
                <aside class='panel inspector' aria-label='Inspector'>
                  <div class='tools'>
                    <Glyph name={edge || arc ? 'mark-fanin' : 'mark-services'} />
                    {edge || arc ? 'Boundary details' : 'Node details'}
                  </div>
                  <div class='inside' key={summary}>
                    {edge
                      ? (
                        <>
                          <h2>{summary}</h2>
                          <span class='badge'>{call && separate ? 'HTTP' : edge.verb}</span>
                          <span class='mono'>{call && 'members.invite'}</span>
                          <hr />
                          <h3>What crosses this boundary</h3>
                          <p>{edge.payload}</p>
                          <h3>Where it is configured</h3>
                          {call && (
                            <p class='mono'>
                              {separate ? "{ kind: 'http' }" : 'NETSCRIPT_UNIFIED_SERVICES=members'}
                            </p>
                          )}
                          <p>
                            {call && separate
                              ? 'Service discovery resolves the address. The SDK sends an HTTP request to the service.'
                              : edge.config}
                          </p>
                          <h3>What changes when separated</h3>
                          <p>{edge.change}</p>
                          <h3>What can fail</h3>
                          <p>{edge.failure}</p>
                          <hr />
                          <a href={guide}>
                            Open {guideTitle} →
                          </a>
                          <a href={module(from!.owner)!.href}>
                            View @netscript/{from!.owner} API →
                          </a>
                        </>
                      )
                      : (
                        <>
                          {arc && (
                            <>
                              <h2>{short(arc.from)} → {short(arc.to)}</h2>
                              <span class='badge'>{arc.kind}</span>
                              <p>{unit(arc.from)} {arc.verb} {unit(arc.to)}</p>
                              <hr />
                            </>
                          )}
                          <h2 class='node-title'>{nodeTitle}</h2>
                          <div class='row'>
                            <b class='mono'>{m.name}</b>
                            <a href={m.id === 'bench' ? m.href : 'https://jsr.io/' + m.name}>
                              {m.id === 'bench' ? 'Source' : m.plugin ? 'Plugin' : 'JSR'}
                            </a>
                          </div>
                          {entity && (
                            <>
                              <a href={entity.href}>
                                Open {entity.kind === 'Guide'
                                  ? 'documentation'
                                  : entity.kind === 'Contribution'
                                  ? 'contribution'
                                  : 'reference'} →
                              </a>
                              {entity.consumers?.length
                                ? <p>Connected packages {entity.consumers.map(unit)}</p>
                                : null}
                            </>
                          )}
                          <hr />
                          <h3>Key exports</h3>
                          {m.highlights.slice(0, 3).map(row)}
                          {!index && (
                            <button type='button' onClick={load}>
                              {error ? 'Retry' : 'All exports and connections'}
                            </button>
                          )}
                          {group('Documented symbols', documented)}
                          {index && group('All exports', symbols)}
                          {group('Plugin contributions', specials)}
                          {group('CLI commands', commands)}
                          {group('Related guides', guides)}
                          <hr />
                          <h3>{policies[m.id] ? 'Access and runtime policy' : 'Active path'}</h3>
                          <p>{policies[m.id] ?? route.map(short).join(' → ')}</p>
                          <h3>One hop from {short(m.id)}</h3>
                          <dl class='neighbors'>
                            <dt>Imports</dt>
                            <Neighbors ids={m.imports} unit={unit} />
                            <dt>Used by</dt>
                            <Neighbors ids={neighbors.map((a) => a.id)} unit={unit} />
                          </dl>
                          {extra.length > 0 && (
                            <button
                              type='button'
                              class='expand docs-raised'
                              aria-expanded={second}
                              onClick={() => expand(!second)}
                            >
                              {second ? 'Collapse' : 'Expand'} second hop (+{extra.length})
                            </button>
                          )}
                          {second && <div class='key'>{extra.map((a) => unit(a.id))}</div>}
                          <hr />
                          <button type='button' class='primary docs-raised' onClick={focus}>
                            Focus this path →
                          </button>
                          <a href={m.href}>View {m.name} API →</a>
                        </>
                      )}
                  </div>
                </aside>
                {scale === 'map' && (
                  <div class='panel legend'>
                    {g.total - g.modules.filter((a) => a.plugin).length} packages and{' '}
                    {g.modules.filter((a) => a.plugin).length} plugins
                    <p class='key'>
                      <span>
                        <Glyph name='plug' /> Plugin connector
                      </span>
                      <span>┄ Contribution</span>
                    </p>
                    <b>→ {path.title}</b>
                    <div class='mono' title={g.referenceOnly?.join(', ')}>
                      {g.modules.length} on map{g.referenceOnly?.length
                        ? ', ' + g.referenceOnly.length + ' reference-only'
                        : ''}
                    </div>
                  </div>
                )}
              </div>
            </div>
            <noscript>
              <h2>Selected path</h2>
              {g.paths.map((p) => (
                <details key={p.id}>
                  <summary>{p.title}</summary>
                  {p.edges.map((e) => (
                    <details key={edgeId(e)}>
                      <summary>
                        {p.nodes.find((n) => n.id === e.from)?.title} {e.verb}{' '}
                        {p.nodes.find((n) => n.id === e.to)?.title}
                      </summary>
                      <p>{e.payload}</p>
                      <p>{e.config}</p>
                      <p>{e.change}</p>
                      <p>{e.failure}</p>
                    </details>
                  ))}
                  <a href={guideUrl(g.legacy, p.guide)}>Open guide</a>
                </details>
              ))}
              <h2>Explore the packages</h2>
              {g.modules.map((a) => (
                <details key={a.id}>
                  <summary>{a.name}</summary>
                  <a href={a.href}>Open API</a>
                  {a.highlights.map((e) => <a key={key(e)} href={e.href}>{e.title}</a>)}
                </details>
              ))}
            </noscript>
          </>
        )}
    </div>
  );
}

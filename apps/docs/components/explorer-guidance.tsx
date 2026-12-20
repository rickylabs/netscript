import { Fragment } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type Corpus, type Explorer, queries, type Section } from '../content/explorer-model.ts';
import { action, Glyph, Switch, useGraphZoom } from './explorer.tsx';

const stages = ['Prerequisite', 'Implementation', 'Verification'];
export function match(
  c: Corpus,
  q: string,
): {
  example: number;
  response?: Corpus['examples'][number];
  weak: boolean;
  ids: number[];
  related: number[];
} {
  const example = queries.findIndex((x) => x.toLowerCase() === q.trim().toLowerCase());
  const response = c.examples[example];
  const terms = [...new Set(q.toLowerCase().match(/[a-z0-9]{3,}/g))].filter((t) =>
    !['the', 'and', 'with', 'for', 'how', 'from', 'can', 'does'].includes(t)
  );
  const hits = response ? [] : c.sections.map((s, i) => {
    const title = (s.heading + ' ' + s.slug).toLowerCase();
    const score = terms.reduce(
      (n, t) => n + (title.includes(t) ? 3 : s.excerpt.toLowerCase().includes(t) ? 1 : 0),
      0,
    );
    return { i, score };
  }).filter((h) => h.score).sort((a, b) => b.score - a.score).slice(0, 5);
  const weak = !response && (!hits.length || hits[0].score < terms.length * 2);
  const ids = response ? c.reading[example] : hits.map((h) => h.i);
  const related = [
    ...new Set(
      [...ids].sort((a, b) => Number(b === ids[1]) - Number(a === ids[1])).flatMap((i) =>
        c.links[i]
      ),
    ),
  ].filter((i) => !ids.includes(i)).slice(0, 3);
  return { example, response, weak, ids, related };
}
export function clean(text: string): string {
  return text.replace(/[`*]/g, '').replace(/\s*[\u2014\u00b7\u2022]\s*/g, ', ')
    .replace(/\s+/g, ' ').trim();
}

function wrap(text: string, n: number) {
  const lines: string[] = [];
  for (const word of clean(text).split(' ')) {
    const last = lines.at(-1);
    if (last && last.length + word.length < n) lines[lines.length - 1] += ' ' + word;
    else if (lines.length < 2) lines.push(word);
    else {
      lines[1] += '…';
      break;
    }
  }
  return lines.map((line, i) => (
    <tspan
      key={i}
      x='0'
      dy={i ? 21 : 0}
      textLength={line.length > n ? n * 7 : undefined}
      lengthAdjust='spacingAndGlyphs'
    >
      {line}
    </tspan>
  ));
}

function Frame({ selected, related = false }: { selected: boolean; related?: boolean }) {
  const r = selected ? 16 : related ? 7 : 11;
  return (
    <>
      {selected &&
        [38, 30].map((size) => (
          <rect key={size} x={-size} y={-size} width={size * 2} height={size * 2} class='pulse' />
        ))}
      <rect x={-r - 6} y={-r - 6} width={2 * r + 12} height={2 * r + 12} class='halo' />
      <rect
        x={-r}
        y={-r}
        width={2 * r}
        height={2 * r}
        stroke='currentColor'
        fill={related && !selected ? 'var(--well)' : 'currentColor'}
      />
      {selected && <rect x='-5' y='-5' width='10' height='10' class='mask' />}
    </>
  );
}

// Route the top branch to the right of the intent label.
const branches = [
  'M254 332H303V229L395 137H462',
  'M254 332H385L393 324H526',
  'M254 332L456 534H459',
];
const anchors = [[462, 137], [526, 324], [459, 534], [704, 85], [760, 266], [710, 480]];
export function Guidance(
  { graph, query, run, list, setList, copy, lookup }: {
    graph: Explorer;
    query: string;
    run: (q: string) => void;
    list: boolean;
    setList: (v: boolean) => void;
    copy: preact.VNode;
    lookup: (id: string) => void;
  },
): preact.VNode {
  const [corpus, set] = useState<Corpus>(),
    [error, fail] = useState(false),
    [raw, drawer] = useState(false);
  const [choice, select] = useState<number>();
  const close = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const zoom = useGraphZoom();
  useEffect(() => {
    select(undefined);
    drawer(false);
  }, [query]);
  function toggleDrawer(open: boolean) {
    drawer(open);
    requestAnimationFrame(() => (open ? close : opener).current?.focus());
  }
  useEffect(() => {
    fetch(graph.base + 'explore/guidance.json').then((r) => r.json()).then(set).catch(() =>
      fail(true)
    );
  }, []);
  const result = useMemo(() => corpus ? match(corpus, query) : undefined, [corpus, query]);
  const legacy = graph.legacy;
  const url = (s: Section) => new URL(s.slug + '/#' + s.section, legacy).href;
  const { response, ids = [], related = [], weak, example = -1 } = result ?? {};
  const all = [...ids, ...related].map((i) => corpus!.sections[i]);
  const selected = choice !== undefined && choice < all.length
    ? choice
    : response && ids.length > 1
    ? 1
    : 0;
  const item = all[selected];
  const label = (i: number) => response && i < 3 ? stages[i] : i < ids.length ? 'Match' : 'Related';
  const showList = list || weak;
  const diagram = ids.slice(0, 3).concat(related).map((i) => corpus!.sections[i]);
  const payload = response ?? { intent: query, match: 'Local section search', sections: all };
  const cited = new Set(
    (response ? [...response.recommendations, ...response.related] : all).map((s) => s.slug),
  );
  const recorded = response?.recommendations.find((r) =>
    r.slug === item?.slug && r.section === item?.section
  );
  const exports = () =>
    lookup(
      ['plugin-workers-core', 'sdk', 'ai', 'plugin-auth-core'][example] ??
        graph.modules.find((m) => item?.excerpt.includes(m.name))?.id ?? 'mcp',
    );
  return (
    <div
      onKeyDown={(e) => {
        if (raw && e.key === 'Escape') toggleDrawer(false);
      }}
    >
      <form
        class='finder'
        onSubmit={(e) => {
          e.preventDefault();
          const q = String(new FormData(e.currentTarget).get('q')).trim();
          if (q) {
            run(q);
            select(undefined);
            drawer(false);
          }
        }}
      >
        <Glyph name='search' />
        <input
          key={query}
          aria-label='Guidance query'
          name='q'
          list='intents'
          defaultValue={query}
          maxLength={500}
          required
        />
        <datalist id='intents'>{queries.map((q) => <option key={q} value={q} />)}</datalist>
        <span class='mono'>Corpus: {graph.channel}</span>
        <button type='submit' class='primary docs-raised'>Run</button>
      </form>
      <div class='controls'>
        <Switch
          label='Guidance view'
          items={{ graph: 'Graph', list: 'List' }}
          value={showList ? 'list' : 'graph'}
          change={(k) => {
            setList(k === 'list');
            drawer(false);
          }}
        />
        <span class='mono disclosure'>
          {response
            ? 'Curated reading order. View the MCP response for the recorded find_guidance ranking.'
            : 'Local section search'}
        </span>
        {example === 0 && (
          <button type='button' class='suggest' onClick={() => run(queries[3])}>
            Try directory access over LDAP →
          </button>
        )}
        {copy}
      </div>
      {!corpus
        ? (
          <p role='status'>
            {error
              ? 'Could not load the guidance index. Reload to try again.'
              : 'Loading guidance…'}
          </p>
        )
        : raw
        ? (
          <div class='panel raw'>
            <div class='tools'>
              <b>{response ? 'find_guidance' : 'Local section search'}</b>{' '}
              {response ? 'Recorded response' : 'Static matches'}
              <button
                ref={close}
                class='docs-raised'
                type='button'
                onClick={() => toggleDrawer(false)}
              >
                Close
              </button>
            </div>
            <pre tabIndex={0}>{JSON.stringify(payload,null,2)}</pre>
            <div class='tools'>
              <button type='button' class='docs-raised' onClick={() => toggleDrawer(false)}>
                Back to sections
              </button>
            </div>
          </div>
        )
        : (
          <div class='columns'>
            <div class='panel'>
              {!showList && (
                <div class='wide'>
                  <div class='tools'>
                    Intent and linked sections<span class='mono'>
                      {Math.min(3, ids.length)} guides / {related.length} related sections
                    </span>
                  </div>
                  <svg
                    viewBox='0 0 884 676'
                    aria-label='Intent and linked sections'
                    {...zoom.gestures}
                  >
                    <g transform={zoom.transform}>
                      <g class='sky'>
                        {[
                          [86, 170],
                          [146, 111],
                          [240, 74],
                          [317, 136],
                          [303, 214],
                          [191, 226],
                          [113, 268],
                          [62, 348],
                          [94, 433],
                          [200, 493],
                          [276, 569],
                          [155, 600],
                          [90, 529],
                          [413, 63],
                          [534, 60],
                          [588, 151],
                          [643, 206],
                          [793, 150],
                          [826, 242],
                          [811, 363],
                          [683, 375],
                          [583, 429],
                          [615, 543],
                          [780, 585],
                        ].map(([x, y]) => (
                          <g key={x}>
                            <rect x={x - 5} y={y - 5} width='10' height='10' />
                          </g>
                        ))}
                        <path d='M146 111H175L212 74H244L306 136M583 429L605 407H661L705 363M86 170L145 111H225L250 136H317V214H191L62 343V375L94 407V433L155 494H280L420 354M86 170H260L294 136M303 214H190L136 268H113L62 319M94 433L200 539H276M90 529H240L280 569H460M90 529L155 594L200 549M413 63H534V82L643 191V206H726L762 242H826V300L740 386H683L583 486V543H615L657 585H780M413 63L460 110H535L631 206H685L741 150H793V180L826 213V242M588 151L643 206H710M811 363H685L643 321H526L615 410V543L553 605H458' />
                      </g>
                      {diagram.map((s, pos) => {
                        const i = pos < Math.min(3, ids.length)
                          ? pos
                          : pos + 3 - Math.min(3, ids.length);
                        const source = all.indexOf(s);
                        const [x, y] = anchors[i];
                        let wire = branches[i];
                        if (i >= 3) {
                          const parent = (i - 3) % Math.min(3, ids.length);
                          const [u, v] = anchors[parent];
                          const start = u + (parent === selected ? 23 : 17);
                          wire = `M${start} ${v}H${x - 100}L${x - 48} ${y}H${x}`;
                        }
                        return (
                          <g
                            key={s.slug + s.section}
                            class='hot'
                            {...action(s.heading, () => select(source))}
                          >
                            <path
                              class='wire'
                              d={wire}
                              stroke-dasharray={i >= 3 ? '4 6' : undefined}
                            />
                            <g transform={`translate(${x} ${y})`}>
                              <Frame selected={source === selected} related={i >= 3} />
                              {i < 3 && (
                                <text text-anchor='middle' y='53' class='mono stage'>
                                  {`0${i + 1} / ${label(i)}`}
                                </text>
                              )}
                              <text
                                text-anchor='middle'
                                y={i < 3 ? 80 : 46}
                                class='section-name'
                                font-size={i < 3 ? 16 : 13}
                              >
                                {wrap(s.heading, i < 3 ? 27 : 21)}
                              </text>
                            </g>
                          </g>
                        );
                      })}
                      <g class='hot' transform='translate(254 332)'>
                        <Frame selected />
                        <text class='mono intent' text-anchor='middle' y='-52'>INTENT</text>
                      </g>
                      <text
                        class='section-name'
                        transform='translate(130 402)'
                        text-anchor='middle'
                        font-size='16'
                      >
                        {wrap(query, 25)}
                      </text>
                    </g>
                  </svg>
                  <div class='tools'>
                    <span class='key'>
                      <span>
                        <i />
                        {response ? 'Curated guide' : 'Matching guide'}
                      </span>
                      <span>
                        <i />Related section
                      </span>
                      <span>
                        <i />Other section
                      </span>
                    </span>
                    {zoom.controls}
                  </div>
                </div>
              )}
              <div class={showList ? 'ranking' : 'ranking rail'}>
                <div class='wide'>
                  <b class='mono'>Intent</b>
                  <h2>{query}</h2>
                </div>
                {weak
                  ? (
                    <p class='warning'>
                      Low confidence. Try a package name or an operation to narrow the search.
                    </p>
                  )
                  : null}
                <h2 class={weak ? '' : 'rail'}>
                  {weak
                    ? 'Closest sections'
                    : response
                    ? 'Curated reading order'
                    : 'Matching sections'}
                </h2>
                {all.map((s, i) => (
                  <Fragment key={s.slug + s.section}>
                    {i === ids.length && <h2 class='wide'>Related sections</h2>}
                    <button
                      type='button'
                      class={i >= ids.length ? 'related' : 'docs-raised'}
                      aria-pressed={selected === i}
                      onClick={() => select(i)}
                    >
                      <span class='mono'>0{i + 1} / {label(i)}</span>
                      {clean(s.heading)}
                      <small class='wide'>
                        {clean(s.excerpt).replace(/^(.{1,82})\s.+$/, '$1…')}
                      </small>
                    </button>
                  </Fragment>
                ))}
                {!all.length && <p>No matching sections. Try one of the recorded queries.</p>}
              </div>
            </div>
            <aside class='panel inspector'>
              <div class='tools'>
                <Glyph name='mark-search' />Selected section
              </div>
              <div class='inside'>
                {item && (
                  <>
                    <h2 aria-live='polite'>{clean(item.heading)}</h2>
                    <span class='badge'>
                      {response
                        ? 'Recorded confidence: ' + response.confidence
                        : weak
                        ? 'Low confidence'
                        : 'Local match'}
                    </span>

                    <hr />
                    <div class='wide'>
                      <h3>
                        {recorded
                          ? 'Why it matched'
                          : response
                          ? 'Reading order'
                          : 'Why it matched'}
                      </h3>
                      <p>
                        {recorded
                          ? clean(recorded.why)
                          : (response
                            ? 'Curated ' + label(selected).toLowerCase() + ' for this example.'
                            : 'The heading or excerpt matches words in your query.')}
                      </p>
                    </div>
                    <h3>Source and heading</h3>
                    <p class='mono'>{item.slug}</p>
                    <b class='mono'># {clean(item.heading)}</b>
                    <h3>Cited excerpt</h3>
                    <blockquote>
                      {clean(item.excerpt.split('##')[0]).split(/(?<=\.)\s/)[0]}
                    </blockquote>
                    <p class='mono'>
                      Estimated tokens ≈ {Math.ceil(JSON.stringify(payload).length / 4)} /{' '}
                      {Math.ceil(
                        [...cited].reduce(
                          (n, slug) => n + corpus.sizes[slug],
                          0,
                        ) / 4,
                      )} in cited documents
                    </p>
                    <small>
                      4 characters per token.{' '}
                      {response ? 'Recorded corpus example' : 'Static matches'} from {graph.channel}
                      {' '}
                      / {corpus.revision.slice(0, 12)}
                    </small>
                    <hr />
                  </>
                )}
                <div class='buttons'>
                  <button
                    class='docs-raised'
                    ref={opener}
                    type='button'
                    onClick={() => toggleDrawer(true)}
                  >
                    {response ? 'View MCP response' : 'View search response'}
                  </button>
                  <button class='docs-raised' type='button' onClick={exports}>
                    Look up exported symbols
                  </button>
                </div>
                {item && <a href={url(item)}>Open documentation →</a>}
              </div>
            </aside>
          </div>
        )}
    </div>
  );
}

import { Fragment } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { type Corpus, type Explorer, queries, type Section } from '../content/explorer-model.ts';
import { action, Arrow, Dot, Glyph, Orbit, Switch } from './explorer.tsx';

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
function clean(text: string) {
  return text.replace(/[`*]/g, '').replace(/[\u2014\u00b7\u2022]/g, ',').replace(
    /\bv?\d+\.\d+(?:\.\d+)?\b/g,
    '',
  ).trim();
}
function wrap(text: string, n: number) {
  const lines = [''];
  for (const word of clean(text).split(' ')) {
    if ((lines.at(-1)! + word).length >= n) lines.push('');
    lines[lines.length - 1] += word + ' ';
  }
  return lines.slice(0, 2).map((line, i) => (
    <tspan key={i} x='0' dy={i ? 21 : 0}>{line.slice(0, n)}</tspan>
  ));
}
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
  const [selected, select] = useState(1);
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
  const item = all[selected] ?? all[0];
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
        if (e.key === 'Escape') drawer(false);
      }}
    >
      <form
        class='finder'
        onSubmit={(e) => {
          e.preventDefault();
          const q = String(new FormData(e.currentTarget).get('q')).trim();
          if (q) {
            run(q);
            select(queries.includes(q) ? 1 : 0);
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
        <button type='submit' class='primary'>Run</button>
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
        <span class='mono'>
          {response ? 'Example ranking　 /　 Static guidance links' : 'Local section search'}
        </span>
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
              <button type='button' onClick={() => drawer(false)}>Close</button>
            </div>
            <pre tabIndex={0}>{JSON.stringify(payload,null,2)}</pre>
            <div class='tools'>
              <button type='button' onClick={() => drawer(false)}>Back to sections</button>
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
                      {ids.length} guides　 / {related.length} related sections
                    </span>
                  </div>
                  <svg viewBox='0 0 884 676' aria-label='Intent and linked sections'>
                    <Arrow />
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
                      ].map(([x, y], i) => (
                        <g key={x}>
                          <path
                            d={`M${x} ${y}q${i % 2 ? 18 : -85} ${i % 2 ? 100 : -50} ${
                              i % 2 ? 90 : -99
                            } ${i % 2 ? 62 : -16}`}
                          />
                          <circle cx={x} cy={y} r='5' />
                        </g>
                      ))}
                    </g>
                    <Orbit x={254} y={329} r={195} />
                    <Orbit x={462} y={138} r={96} />
                    <Orbit x={525} y={323} r={132} />
                    <Orbit x={460} y={534} r={99} />
                    {diagram.map((s, pos) => {
                      const i = pos < Math.min(3, ids.length)
                        ? pos
                        : pos + 3 - Math.min(3, ids.length);
                      const source = all.indexOf(s);
                      const [x, y] =
                        [[462, 137], [526, 324], [459, 534], [704, 85], [760, 266], [710, 480]][i];
                      const [u, v] = i < 3
                        ? [254, 332]
                        : [[462, 137], [526, 324], [459, 534]][i - 3];
                      return (
                        <g
                          key={s.slug + s.section}
                          class='hot'
                          {...action(s.heading, () => select(source))}
                        >
                          <path
                            class='wire'
                            d={`M${u} ${v}Q${i < 3 ? u + 30 : x - 120} ${y - 36} ${x} ${y}`}
                            stroke-dasharray={i >= 3 ? '4 6' : undefined}
                          />
                          <g transform={`translate(${x} ${y})`}>
                            {i < 3
                              ? (
                                <Dot
                                  selected={source === selected}
                                  r={source === selected ? 17 : 11}
                                />
                              )
                              : <circle class='halo' r='9' />}
                            {i < 3 && (
                              <text text-anchor='middle' y='47' class='mono'>
                                0{i + 1} / {label(i)}
                              </text>
                            )}
                            <text
                              text-anchor='middle'
                              y={i < 3 ? 78 : 36}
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
                      <Dot selected r={17} />
                      <text class='mono' text-anchor='middle' y='-52'>INTENT</text>
                    </g>
                    <text transform='translate(120 402)' text-anchor='middle' font-size='16'>
                      {wrap(query, 25)}
                    </text>
                  </svg>
                  <div class='tools'>
                    ●　Ranked guide　　 ◎　Related section　　 ○　Other section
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
                  : response && list && response.confidence === 'low'
                  ? (
                    <p class='warning'>
                      Low confidence in the recorded response. The example below uses a curated
                      reading order.
                    </p>
                  )
                  : null}
                <h2 class={weak ? '' : 'rail'}>{weak ? 'Closest sections' : 'Ranked sections'}</h2>
                {all.map((s, i) => (
                  <Fragment key={s.slug + s.section}>
                    {i === ids.length && <h2 class='wide'>Related sections</h2>}
                    <button
                      type='button'
                      class={i >= ids.length ? 'related' : ''}
                      aria-pressed={selected === i}
                      onClick={() => select(i)}
                    >
                      <span class='mono'>0{i + 1} / {label(i)}</span>
                      {clean(s.heading)}
                      <small class='wide'>{clean(s.excerpt).slice(0, 82)}</small>
                    </button>
                  </Fragment>
                ))}
                {!all.length && <p>No matching sections. Try one of the recorded queries.</p>}
              </div>
            </div>
            <aside class='panel inspector'>
              <div class='tools'>
                <Glyph name='search' />Selected section
              </div>
              <div class='inside'>
                {item && (
                  <>
                    <h2 aria-live='polite'>{clean(item.heading)}</h2>
                    <span class='badge'>
                      Confidence: {response?.confidence ?? (weak ? 'low' : 'local match')}
                    </span>
                    {response ? 'Example ranking' : 'Static search'}
                    <hr />
                    <div class='wide'>
                      <h3>Why it matched</h3>
                      <p>
                        {recorded?.why ?? (response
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
                      Estimated tokens　≈ {Math.ceil(JSON.stringify(payload).length / 4)} /{' '}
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
                  <button type='button' onClick={() => drawer(true)}>
                    {response ? 'View MCP response' : 'View search response'}
                  </button>
                  <button type='button' onClick={exports}>Look up exported symbols</button>
                </div>
                {item && <a href={url(item)}>Open documentation　→</a>}
              </div>
            </aside>
          </div>
        )}
    </div>
  );
}

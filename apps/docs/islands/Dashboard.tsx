import { useEffect, useState } from 'preact/hooks';
import type { VNode } from 'preact';
import { createChart } from '@netscript/charts';
import { OverTime } from '@netscript/charts/over-time';
import { Ranking } from '@netscript/charts/ranking';
import { Share } from '@netscript/charts/share';
import { Rows } from '@netscript/charts/rows';
import { Compare } from '@netscript/charts/compare';
import { Swarm } from '@netscript/charts/swarm';
import { Flow } from '@netscript/charts/flow';
import { Scatter } from '@netscript/charts/scatter';
import {
  cacheLinks,
  comparison,
  components,
  cpus,
  defaults,
  family,
  fmt,
  fromUrl,
  groups,
  type Model,
  modes,
  next,
  operations,
  ordinal,
  percentiles,
  query,
  type Receipts,
  type Selection,
  stable,
  type Stack,
  sum,
  support,
} from '../content/benchmark-model.ts';
import {
  Duel,
  focus,
  Panel,
  Picker,
  Runtimes,
  Scaling,
  Switch,
  Web,
} from '../components/benchmark-panels.tsx';
interface Props {
  data: Receipts;
  sections: { title: string; note: string; id?: string }[];
}
const part = (selector: string, e: Event) => (e.target as Element).closest<HTMLElement>(selector);
const byCost = (s: Stack) => sum(s.cpu!);
const Ramp = createChart<Record<string, number | null>>();
/** Join the measured rates on one x axis. Between samples the line is straight on the log scale. */
function ramp(stacks: Stack[]): { rate: number; [next]: number | null }[] {
  const rates = [...new Set(stacks.flatMap((s) => s.load!.map((p) => p[0])))].sort((a, b) => a - b);
  return rates.map((rate) => {
    const row: Record<string, number | null> & { rate: number; [next]: number | null } = {
      rate,
      [next]: null,
    };
    for (const s of stacks) {
      const steps = s.load!, i = steps.findIndex((p) => p[0] >= rate);
      if (i === -1 || (!i && steps[i][0] !== rate)) {
        row[s.id] = null;
        continue;
      }
      const [x, , y] = steps[i];
      if (x === rate) {
        row[s.id] = y;
        continue;
      }
      const [a, , b] = steps[i - 1];
      row[s.id] = b * (y / b) ** ((rate - a) / (x - a));
    }
    return row;
  });
}
const missing = <p>No measurement for the database-only test.</p>;
function stackSwitch(m: Model, current: number, change: (i: number) => void) {
  return (
    <Switch
      label='Stack'
      options={['ns-next', 'ns-stable', m.label(m.vs)]}
      current={current}
      change={change}
    />
  );
}
export default function Dashboard({ data, sections }: Props): VNode {
  useEffect(() => {
    // The charts take their height late. A link to a heading below them then has to arrive again,
    // unless the reader has moved on.
    let target = document.getElementById(location.hash.slice(1));
    const stay = () => target = null;
    const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'hashchange', 'popstate'];
    for (const input of inputs) addEventListener(input, stay, { once: true, passive: true });
    const load = () => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = document.querySelector<HTMLElement>('[data-charts]')!.dataset.charts!;
      link.onload = () => target?.scrollIntoView({ behavior: 'instant' });
      document.head.append(link);
    };
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      load();
    }, { rootMargin: '160px' });
    if (target) load();
    else {
      for (const panel of document.querySelectorAll('.dashboard .panel:not(.hero)')) {
        observer.observe(panel);
      }
    }
    return () => {
      observer.disconnect();
      for (const input of inputs) removeEventListener(input, stay);
    };
  }, []);
  const [state, set] = useState(defaults),
    [filters, open] = useState(false),
    [ready, activate] = useState(false);
  const [copied, feedback] = useState('');
  const [feature, chooseFeature] = useState(3);
  const { cpu, group } = state;
  const m = comparison(data, state), { vs, label, full, context } = m;
  const rival = label(vs);
  const url = query({ ...state, vs });
  useEffect(() => {
    const restore = () => {
      set(fromUrl(new URLSearchParams(location.search)));
      activate(true);
    };
    restore();
    addEventListener('popstate', restore);
    return () => removeEventListener('popstate', restore);
  }, []);
  useEffect(() => {
    if (ready && location.search !== url) {
      history.replaceState(history.state, '', location.pathname + url + location.hash);
    }
    feedback('');
  }, [ready, url]);
  useEffect(() => {
    if (copied === 'Copied') {
      const timer = setTimeout(() => feedback(''), 2000);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [copied]);
  function update(p: Partial<Selection>) {
    const s = { ...state, vs, ...p };
    set({ ...s, vs: comparison(data, s).vs });
  }
  function select(id: string) {
    if (id !== next && id !== stable && m.cells[id]) {
      update({ vs: id, ...(!m.rivals.includes(id) && { group: 0 }) });
    }
  }
  function rowClick(e: Event) {
    const row = part('tr,li', e);
    if (!row) return;
    const name = row.querySelector('th,[data-part=name]')?.textContent;
    const id = m.rivals.find((id) => label(id) === name);
    if (id) select(id);
  }
  async function copy() {
    try {
      const address = new URL(location.href);
      address.search = url;
      await navigator.clipboard.writeText(address.href);
      feedback('Copied');
    } catch {
      feedback(location.href);
    }
  }
  const intro = (i: number) => (
    <div class='intro'>
      <h2 id={sections[i].id}>{sections[i].title}</h2>
      <p>{sections[i].note}</p>
    </div>
  );
  return (
    <div class='dashboard' data-ready={ready || undefined} onClick={rowClick}>
      <div
        class='controls'
        onKeyDown={(e) => {
          if (e.key === 'Escape') open(false);
        }}
      >
        <div class='compact'>
          <div>
            ns-next vs. {rival}
            <small>{context}</small>
          </div>
          <button type='button' aria-expanded={filters} onClick={() => open(!filters)}>
            Filters
          </button>
        </div>
        <div class='filters' data-open={filters || undefined}>
          <div class='bar'>
            <span>Compare NetScript-next with</span>
            <Picker m={m} select={select} />
            <Switch
              label='Workload'
              options={modes}
              current={+!full}
              change={(i) => update({ mode: i ? 'raw' : 'batteries' })}
            />
            <Switch
              label='CPU budget'
              options={cpus.map((c) => c + ' vCPU')}
              current={cpus.indexOf(cpu)}
              change={(i) => update({ cpu: cpus[i] })}
            />
            <Switch
              label='Stack group'
              options={groups}
              current={group}
              change={(group) => update({ group })}
            />
          </div>
          <div class='bar bottom'>
            <span>Select a stack in any chart to compare it.</span>
            {copied && copied !== 'Copied'
              ? (
                <input
                  aria-label='Select and copy this link'
                  value={copied}
                  readOnly
                  onFocus={(e) => e.currentTarget.select()}
                />
              )
              : <samp>/benchmarks/{url}</samp>}
            <button type='button' aria-live='polite' onClick={copy}>
              {copied === 'Copied' ? 'Copied' : 'Copy comparison link'}
            </button>
          </div>
        </div>
      </div>
      <Hero m={m} />
      {intro(0)}
      <Duel m={m} select={select} />
      {intro(1)}
      <Latency m={m} select={select} />
      {intro(2)}
      <Start m={m} />
      {intro(3)}
      <Costs m={m} select={select} />
      {intro(4)}
      <Operations m={m} />
      {intro(5)}
      <Scaling m={m} select={select} cpu={cpu} />
      {intro(6)}
      <Web data={data} vs={vs} select={select} />
      {intro(7)}
      <Runtimes data={data} />
      {intro(8)}
      <div class='matrix'>
        <div class='bar'>
          <strong>
            Features by framework<small>
              From the documentation of each project, December 2026
            </small>
          </strong>
          {Object.values(support).map((v, i) => <span key={v}>{['■', '◩', '□', '–'][i]} {v}</span>)}
        </div>
        <label>
          Feature{' '}
          <select onChange={(e) => chooseFeature(e.currentTarget.selectedIndex)}>
            {data.features.map((name, i) => (
              <option key={name} selected={feature === i}>{name}</option>
            ))}
          </select>
        </label>
        <div class='scroll' tabIndex={0} role='region' aria-label='Feature matrix'>
          <table>
            <thead>
              <tr>
                <th>Framework</th>
                {data.features.map((n, i) => (
                  <th key={n} data-feature={feature === i || undefined}>{n}</th>
                ))}
                <th>Built in</th>
              </tr>
            </thead>
            <tbody>
              {data.support.map(([name, codes]) => {
                const count = codes.split('f').length - 1;
                const id = Object.keys(m.cells).find((id) =>
                  label(id) === name || label(id).startsWith(name + ' ')
                );
                return (
                  <tr
                    data-tone={name === 'NetScript' ? 1 : id && id === vs ? 3 : 2}
                    onClick={() => id && select(id)}
                  >
                    <th>{name}</th>
                    {Array.from(
                      codes,
                      (c, i) => (
                        <td data-feature={i === feature || undefined} title={support[c]}>
                          <span aria-hidden='true'>{{ f: '■', p: '◩', c: '□', u: '–' }[c]}</span>
                          <span class='sr'>{support[c]}</span>
                        </td>
                      ),
                    )}
                    <td>
                      <i style={{ width: count * 7 + '%' }} />
                      {count}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
interface ChartProps {
  m: Model;
  select: (id: string) => void;
}
function Hero({ m }: { m: Model }) {
  const [play, replay] = useState({ id: 0, duration: 1000 });
  const { cells, stacks, cold, context, vs, label } = m,
    ns = cells[next],
    st = cells[stable],
    rank = m.rank(next, 0);
  const unitSize = Math.ceil(stacks[0].rps / 320);
  const kpis = [
    ['p99 latency', ns.p[3], st.p[3], 'ms'],
    ['Cold start', cold[0].values[7], cold[1].values[7], 'ms'],
    ['Idle memory', ns.idle, st.idle, 'MiB'],
    ['CPU time per request', ns.cpu && sum(ns.cpu), st.cpu && sum(st.cpu), 'ms'],
  ] as const;
  return (
    <>
      <Panel
        title='One second of traffic'
        note={context + ', 64 connections'}
        kind='hero'
        tools={
          <div class='replay'>
            {[1000, 4000].map((duration) => (
              <button
                type='button'
                onClick={() => replay({ id: play.id + 1, duration })}
              >
                {duration === 1000 ? 'Replay' : 'Replay at ¼ speed'}
              </button>
            ))}
          </div>
        }
        table={[
          ['Stack', 'Requests/s', 'Slowest run'],
          ...stacks.map((s) => [s.name, s.rps, s.runs ? Math.min(...s.runs) : 'no repeat run']),
        ]}
      >
        <div class='overview'>
          <div>
            <big>{fmt(ns.rps)}</big>
            <strong>requests per second, NetScript-next</strong>
            <p>
              {ordinal(rank)} of {stacks.length} stacks{rank > 1 && rank <= 3
                ? ', behind ' + stacks.slice(0, rank - 1).map((s) => s.name).join(' and ')
                : ''}. NetScript-stable serves {fmt(st.rps)}.
            </p>
          </div>
          <div>
            <p>
              <span aria-hidden='true'>■</span>One square <span class='wideUnit'>{unitSize}</span>
              <span class='narrowUnit'>{unitSize * 2}</span> requests
            </p>
            <p>
              <span aria-hidden='true'>▪</span>Faint squares above the slowest run
            </p>
          </div>
          <big>1.00 s</big>
        </div>
        <div
          key={play.id}
          class={play.id ? 'playing' : ''}
          style={{
            '--duration': play.duration + 'ms',
            '--step': 100 * unitSize * 4 / stacks[0].rps + '%',
          }}
        >
          <Ranking
            title='One second of traffic'
            data={stacks}
            name='name'
            value='rps'
            form='units'
            focus={focus(vs)}
            sure={(s) => s.runs ? Math.min(...s.runs) : s.rps}
          />
        </div>
      </Panel>
      <div class='grid four kpis'>
        {kpis.map(([title, v, other, unit], i) => (
          <Panel
            title={title}
            note={'ns-next and ns-stable' + (i === 1 ? ', 1 vCPU' : '')}
            table={v && other
              ? [['Stack', unit], [label(next), v], [label(stable), other]]
              : undefined}
          >
            {v && other
              ? (
                <>
                  <p>
                    <big>{fmt(v, i === 3 ? 2 : 0)}</big> {unit}{' '}
                    <span class='delta'>{fmt(100 * (v / other - 1), 0)}%</span>
                  </p>
                  {i === 0
                    ? (
                      <svg viewBox='0 0 240 100' aria-label='Latency percentiles'>
                        {[st, ns].map((s, j) => (
                          <polyline
                            points={s.p.map((n, k) =>
                              [0, 125, 166, 203, 221, 240][k] + ',' +
                              (100 - n * 95 / Math.max(st.p[5], ns.p[5]))
                            ).join(' ')}
                            fill='none'
                            stroke={j ? 'var(--hot)' : 'currentColor'}
                            stroke-width='2'
                          />
                        ))}
                      </svg>
                    )
                    : [ns, st].map((s, j) => (
                      <div class='mini' data-metric={i} data-tone={j + 1}>
                        {j ? 'ns-stable' : 'ns-next'}, {fmt(j ? other : v, i === 3 ? 2 : 0)}
                        {i === 2 ? ' to ' + fmt(s.peak) : ''} {unit}
                        <div>
                          {(i === 3
                            ? s.cpu!
                            : i === 2
                            ? [s.idle, s.peak - s.idle]
                            : [j ? other : v]).map((n) => (
                              <i
                                style={{
                                  width: n * 100 /
                                      (i === 2 ? Math.max(ns.peak, st.peak) : Math.max(v, other)) +
                                    '%',
                                }}
                              />
                            ))}
                        </div>
                      </div>
                    ))}
                  <small class='key'>
                    {[
                      ['p50 ' + fmt(ns.p[0]) + ' ms', 'p99.9 ' + fmt(ns.p[4]) + ' ms'],
                      [
                        'Fastest ' + cold[0].values[0] + ' ms',
                        'Slowest ' + cold[0].values.at(-1) + ' ms',
                      ],
                      ['Peak ' + ns.peak + ' MiB', fmt(ns.rps / ns.peak, 0) + ' req/s per MiB'],
                      ns.cpu
                        ? [
                          'Application ' + fmt(ns.cpu[0] * 100 / v, 0) + '%',
                          'PostgreSQL ' +
                          fmt(ns.cpu[1] * 100 / v, 0) + '%',
                        ]
                        : [],
                    ][i].map((value) => <span key={value}>{value}</span>)}
                  </small>
                </>
              )
              : missing}
          </Panel>
        ))}
      </div>
    </>
  );
}
function Latency({ m, select }: ChartProps) {
  const [rate, setRate] = useState(2),
    [operation, setOperation] = useState(0),
    [waffle, setWaffle] = useState(0);
  const { cells, stacks, vs, label, picks, full, context } = m, ns = cells[next], tone = focus(vs);
  const ordered = [...stacks].sort((a, b) => b.slo! - a.slo!);
  const latencies = stacks.map((s) => ({ ...s, times: full ? s.L![2 - rate]?.[operation] : s.p }))
    .filter((s) => s.times).sort((a, b) => a.times![3] - b.times![3]);
  const hundred = latencies.find((s) => s.id === picks[waffle])?.times;
  return (
    <>
      <div class='grid eight'>
        <Panel
          title='Latency of every stack'
          note={context}
          tools={full && (
            <Switch
              label='Load'
              options={['50 req/s', '200 req/s', '64 connections']}
              current={rate}
              change={setRate}
            />
          )}
          table={[['Stack', ...percentiles], ...latencies.map((s) => [s.name, ...s.times!])]}
        >
          {full && (
            <Switch
              label='Operation'
              options={['All', ...operations]}
              current={operation}
              change={setOperation}
            />
          )}
          <Rows
            title='Latency of every stack'
            data={latencies}
            name='name'
            focus={tone}
            form='steps'
            scale='log'
            shown={3}
            parts={percentiles.map((label, i) => ({
              label,
              value: (s: typeof latencies[number]) => s.times![i],
            }))}
          />
          {stacks.length !== latencies.length && (
            <p>
              No sample for{' '}
              {stacks.filter((s) => !latencies.some((l) => l.id === s.id)).map((s) => s.name).join(
                ', ',
              )}.
            </p>
          )}
        </Panel>
        <Panel
          title='One hundred requests'
          note={context}
          table={hundred
            ? [
              ['Requests', 'Up to (ms)'],
              ...[50, 40, 5, 4, 1].map((n, i) => [n, hundred[i === 4 ? 5 : i]]),
            ]
            : undefined}
        >
          {stackSwitch(m, waffle, setWaffle)}
          {hundred
            ? (
              <Share
                title='One hundred requests'
                form='waffle'
                data={[50, 40, 5, 4, 1].map((value, i) => ({
                  value,
                  name: 'Up to ' + fmt(hundred[i === 4 ? 5 : i]) + ' ms',
                }))}
                name='name'
                value='value'
              />
            )
            : <p>No sample at this request rate.</p>}
        </Panel>
      </div>
      <Panel
        title='p99 latency as the request rate rises'
        note={'Open loop, ' + context}
        kind='load'
        table={full
          ? [
            ['Stack', 'Requests/s', 'p99 ms'],
            ...stacks.flatMap((s) => s.load!.map(([rate, , p]) => [s.name, rate, p])),
          ]
          : undefined}
      >
        {full
          ? (
            <>
              <div>
                <p>
                  <big>{fmt(ns.slo!)}</big> requests per second with p99 ≤ 100 ms
                </p>
                <div class='key'>
                  {picks.map((id) => (
                    <span key={id} data-tone={tone({ id })}>
                      <i data-part='swatch' />
                      {label(id)}
                    </span>
                  ))}Other stacks
                </div>
                <div
                  onClick={(e) => {
                    const line = part('[data-path]', e);
                    if (line) select(line.dataset.path!);
                  }}
                >
                  <OverTime
                    key={m.ids.join(',')}
                    title='p99 latency (ms)'
                    form='line'
                    x='rate'
                    y={next}
                    label={label(next)}
                    data={ramp(stacks)}
                    curve='straight'
                    scale='log'
                    goal={{ value: 100, label: 'p99 limit, 100 ms' }}
                  >
                    {stacks.filter((s) => s.id !== next).map((s) => (
                      <Ramp.Line y={s.id} label={s.name} tone={tone(s) ?? 'quiet'} />
                    ))}
                  </OverTime>
                </div>
              </div>
              <div>
                Highest rate under the limit<Ranking
                  title='Highest rate under the limit'
                  form='line'
                  data={ordered}
                  name='name'
                  value={(s) => s.slo!}
                  focus={tone}
                />
              </div>
            </>
          )
          : missing}
      </Panel>
    </>
  );
}
function Start({ m }: { m: Model }) {
  const { warm, vs, label, cold } = m, rival = label(vs), warmValues = warm[vs]?.warm;
  return (
    <div class='grid seven'>
      <Panel
        title='Throughput after a restart'
        note='Full application, 2 vCPU, 15-second intervals'
        table={[
          ['Seconds', 'ns-next', rival],
          ...(warmValues ?? warm[next].warm!).map((
            v,
            i,
          ) => [
            (i + 1) * 15,
            warm[next].warm![i] ?? 'not measured',
            warmValues ? v : 'not measured',
          ]),
        ]}
      >
        <p>
          <big>{fmt(warm[next].warm![0])}</big> req/s {warmValues
            ? rival + ' averaged ' + fmt(warmValues[0]) + ' req/s in the first 15 s.'
            : 'No 2-vCPU warm-up sample for ' + rival + '.'}
        </p>
        <OverTime
          key={vs}
          title='Throughput after a restart'
          form='pair'
          curve='step'
          x='seconds'
          y='ns'
          label={label(next)}
          before={warmValues ? { y: 'other', label: rival } : undefined}
          data={(warmValues ?? warm[next].warm!).map((v, i) => ({
            seconds: 15 * (i + 1),
            ns: warm[next].warm![i] ?? null,
            other: v,
          }))}
        />
      </Panel>
      <Panel
        title='Every cold start'
        note='Container start to first response, 1 vCPU, 15 starts each'
        table={[[
          'Stack',
          ...cold[0].values.map((_, i) => i + 1),
        ], ...cold.map((c) => [c.name, ...c.values])]}
      >
        <Swarm title='Every cold start' groups={cold} />
      </Panel>
    </div>
  );
}
function Costs({ m, select }: ChartProps) {
  const [cost, setCost] = useState(0),
    [ring, setRing] = useState(0),
    [slice, setSlice] = useState(-1),
    [share, setShare] = useState(0);
  const { cells, stacks, vs, label, picks, full, context } = m,
    ns = cells[next],
    tone = focus(vs),
    rival = label(vs);
  const parts = components.map((name, i) => ({ name, value: cells[picks[ring]].cpu?.[i] ?? 0 }));
  const costNames = ['Memory', 'CPU time', 'p99', 'Image'], axis = full ? cost : cost === 2 ? 2 : 0;
  const x = (s: Stack) => [s.peak, s.cpu && byCost(s), s.p[3], s.img][axis]!;
  const xLabel = ['Peak memory (MiB)', 'CPU time (ms)', 'p99 (ms)', 'Image (MiB)'][axis];
  // Scatter orders marks by their plotted x and y coordinates.
  const points = [...stacks].sort((a, b) => x(a) - x(b) || a.rps - b.rps);
  const memory = [...stacks].sort((a, b) => a.peak - b.peak);
  const cpuRows = full ? [...stacks].sort((a, b) => byCost(a) - byCost(b)) : [];
  return (
    <>
      <div class='grid eight'>
        <Panel
          title='Throughput against cost'
          note={context + ', log scales'}
          tools={
            <Switch
              label='Cost'
              options={full ? costNames : ['Memory', 'p99']}
              current={full ? axis : axis / 2}
              change={(i) => setCost(full ? i : i * 2)}
            />
          }
          table={[['Stack', xLabel, 'Requests/s'], ...points.map((s) => [s.name, x(s), s.rps])]}
        >
          <p class='key'>
            <span>■ {groups[1]}</span>
            <span>◆ {groups[2]}</span>
            <span>● {groups[3]}</span>
          </p>
          <div
            onClick={(e) => {
              const dot = part('[data-part=point]', e);
              if (dot) {
                select(
                  points[
                    Array.from(dot.parentElement!.querySelectorAll('[data-part=point]')).indexOf(
                      dot,
                    )
                  ].id,
                );
              }
              const id = m.rivals.find((id) =>
                label(id) === part('[data-part=name]', e)?.textContent
              );
              if (id) select(id);
            }}
          >
            <Scatter
              title='Throughput against cost'
              data={points}
              name='name'
              x={x}
              y='rps'
              xLabel={xLabel}
              yLabel='Requests/s'
              focus={tone}
              sign={(s) =>
                family(s.id) === 1 ? 'square' : family(s.id) === 2 ? 'diamond' : 'circle'}
              scale='log'
              ratios={(axis === 1 ? [100, 1000, 10000] : [1, 10, 100]).map((value) => ({
                value,
                label: fmt(value) + ' req/s per ' + (axis === 0 || axis === 3 ? 'MiB' : 'ms'),
              }))}
            />
          </div>
        </Panel>
        <Panel
          title='Idle and peak memory'
          note={context}
          table={[
            ['Stack', 'Idle MiB', 'Peak MiB'],
            ...memory.map((s) => [s.name, s.idle, s.peak]),
          ]}
        >
          <p>
            <big>{fmt(ns.rps / ns.peak, 0)}</big> req/s per MiB. {rival} averaged{' '}
            {fmt(cells[vs].rps / cells[vs].peak, 1)}.
          </p>
          <style>
            {memory.map((s, i) =>
              tone(s)
                ? '[data-chart=compare] li[data-i="' + i + '"]{--tone:var(--' +
                  (s.id === next ? 'hot' : s.id === stable ? 'ns-fg' : 'blue') + ')}'
                : ''
            ).join('')}
          </style>
          <Compare
            title='Idle and peak memory'
            form='range'
            data={memory}
            name='name'
            before='idle'
            value='peak'
            labels={['Idle', 'Peak MiB']}
          />
        </Panel>
      </div>
      <div class='grid fourEight'>
        <Panel
          title='CPU time of one request'
          note={context}
          table={full ? [['Component', 'ms'], ...parts.map((p) => [p.name, p.value])] : undefined}
        >
          {full
            ? (
              <>
                {stackSwitch(m, ring, (i) => {
                  setRing(i);
                  setSlice(-1);
                })}
                <div
                  onClick={(e) => {
                    const wheel = part('[data-part=whole]', e);
                    if (!wheel) {
                      const item = part('li', e);
                      setSlice(item ? Number(item.dataset.i) : -1);
                      return;
                    }
                    const { left, top, width } = wheel.getBoundingClientRect();
                    const x = e.clientX - left - width / 2, y = e.clientY - top - width / 2;
                    if (Math.hypot(x, y) < width * .37) {
                      setSlice(-1);
                      return;
                    }
                    let remaining = ((Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1) *
                      sum(cells[picks[ring]].cpu!);
                    setSlice(parts.findIndex((p) => (remaining -= p.value) <= 0));
                  }}
                >
                  <Share
                    title='CPU time of one request'
                    form='ring'
                    data={parts}
                    name='name'
                    value='value'
                    total={slice < 0
                      ? fmt(sum(cells[picks[ring]].cpu!), 2)
                      : fmt(parts[slice].value)}
                    unit={slice < 0 ? 'ms of CPU time' : parts[slice].name + ' (ms)'}
                    format={{ maximumFractionDigits: 3 }}
                  />
                </div>
              </>
            )
            : missing}
        </Panel>
        <Panel
          title='CPU time by component'
          note={context + ', 64 connections'}
          tools={full && (
            <Switch
              label='CPU values'
              options={['Time', 'Share']}
              current={share}
              change={setShare}
            />
          )}
          table={full
            ? [['Stack', ...components], ...cpuRows.map((s) => [s.name, ...s.cpu!])]
            : undefined}
        >
          {full
            ? (
              <Rows
                title='CPU time by component'
                data={cpuRows}
                name='name'
                focus={(s) => tone(s) ?? 'quiet'}
                max={6}
                form={share ? 'share' : 'stack'}
                parts={components.map((label, i) => ({ label, value: (s: Stack) => s.cpu![i] }))}
              />
            )
            : missing}
        </Panel>
      </div>
    </>
  );
}
function Operations({ m }: { m: Model }) {
  const [percent, setPercent] = useState(2), [cache, setCache] = useState(0);
  const { cells, stacks, vs, picks, full, context } = m, tone = focus(vs);
  const counts = cacheLinks(cells[picks[cache]]);
  const heatPercentiles = [0, 2, 3];
  const heatIndex = heatPercentiles[percent];
  const heat = full ? stacks.map((s) => s.L![0]!.slice(1).map((v) => v[heatIndex])) : [];
  const hot = Math.max(...heat.flat());
  return (
    <div class='grid seven'>
      <Panel
        title='Latency by operation'
        note={'Milliseconds, ' + context + ', 64 connections'}
        tools={full && (
          <Switch
            label='Percentile'
            options={heatPercentiles.map((i) => percentiles[i])}
            current={percent}
            change={setPercent}
          />
        )}
        table={full
          ? [['Stack', ...operations], ...stacks.map((s, i) => [s.name, ...heat[i]])]
          : undefined}
      >
        {full
          ? (
            <table class='heat'>
              <thead>
                <tr>
                  <th>Stack</th>
                  {operations.map((o) => <th key={o}>{o}</th>)}
                </tr>
              </thead>
              <tbody>
                {stacks.map((s, i) => (
                  <tr data-tone={tone(s)}>
                    <th>{s.name}</th>
                    {heat[i].map((n) => (
                      <td style={{ '--level': (8 + 32 * Math.sqrt(n / hot)) + '%' }}>
                        {fmt(n, n < 10 ? 1 : 0)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )
          : missing}
      </Panel>
      <Panel
        title='Cache requests'
        note={context}
        tools={stackSwitch(m, cache, setCache)}
        table={counts.length
          ? [['From', 'To', 'Requests'], ...counts.map((l) => [l.from, l.to, l.value])]
          : undefined}
      >
        {counts.length
          ? (
            <>
              <p>
                <big>{fmt(counts[2].value * 100 / counts[0].value, 0)}%</big>{' '}
                of reads come from Redis
              </p>
              <Flow
                title='Cache requests'
                links={counts}
                tone={(n) => n === 'Redis' ? 1 : n === 'PostgreSQL' ? 4 : 2}
              />
            </>
          )
          : <p>No cache counts for this stack</p>}
      </Panel>
    </div>
  );
}

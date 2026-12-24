import type { ComponentChildren, VNode } from 'preact';
import { useState } from 'preact/hooks';
import {
  fmt,
  measures,
  type Model,
  modes,
  next,
  ordinal,
  type Receipts,
  runtimeAxes,
  runtimeUnits,
  stable,
  type Table,
  units,
} from '../content/benchmark-model.ts';
import { Ranking } from '@netscript/charts/ranking';
import { Radar } from '@netscript/charts/radar';
import { Goal } from '@netscript/charts/goal';
export function Switch(
  { options, current, change, label }: {
    options: string[];
    current: number;
    change: (i: number) => void;
    label: string;
  },
): VNode {
  return (
    <div class='switch' role='group' aria-label={label}>
      {options.map((v, i) => (
        <button
          type='button'
          aria-pressed={current === i}
          onClick={() => change(i)}
        >
          {v}
        </button>
      ))}
    </div>
  );
}
export function Panel(
  { title, note, tools, table, children, kind = '' }: {
    title: string;
    note?: string;
    tools?: ComponentChildren;
    table?: Table;
    children: ComponentChildren;
    kind?: string;
  },
): VNode {
  return (
    <section class={'panel ' + kind} aria-label={title}>
      <div class='top'>
        <div>
          <strong>{title}</strong>
          <small>{note}</small>
        </div>
        {tools}
      </div>
      {table && (
        <details>
          <summary aria-label={'Table for ' + title} title='Table view'>
            <Line d='M4.5 8A2.5 2.5 0 0 1 7 5.5H17A2.5 2.5 0 0 1 19.5 8V16A2.5 2.5 0 0 1 17 18.5H7A2.5 2.5 0 0 1 4.5 16ZM4.5 10.2H19.5M10 10.2V18.5' />
          </summary>
          <div class='scroll' tabIndex={0} role='region' aria-label={title}>
            <table aria-label={title}>
              <thead>
                <tr>{table[0].map((h) => <th key={h}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {table.slice(1).map(([name, ...row]) => (
                  <tr>
                    <th scope='row'>{name}</th>
                    {row.map((v, i) => <td key={i}>{typeof v === 'number' ? fmt(v) : v}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <div class='drawing'>{children}</div>
    </section>
  );
}
/** A drawing of one line, as the icons of the documentation. */
export const Line = ({ d }: { d: string }): VNode => (
  <svg
    viewBox='0 0 24 24'
    fill='none'
    stroke='currentColor'
    stroke-width='1.75'
    stroke-linecap='round'
    stroke-linejoin='round'
    aria-hidden='true'
  >
    <path d={d} />
  </svg>
);
/** A choice from a list. */
export function Choice(
  { label, value, options, change }: {
    label: string;
    value: string;
    options: readonly (readonly [value: string, name: string])[];
    change: (value: string) => void;
  },
): VNode {
  return (
    <span class='docs-select'>
      <select aria-label={label} value={value} onChange={(e) => change(e.currentTarget.value)}>
        {options.map(([id, name]) => (
          <option key={id} value={id} selected={id === value}>{name}</option>
        ))}
      </select>
      <Line d='M6 9.5L12 15.5L18 9.5' />
    </span>
  );
}
export type Select = (id: string) => void;
export function Picker({ m, select }: { m: Model; select: Select }): VNode {
  return (
    <Choice
      label='Rival'
      value={m.vs}
      options={m.rivals.map((id) => [id, m.label(id)] as const)}
      change={select}
    />
  );
}
export function focus(vs: string): (s: { id: string }) => 1 | 2 | 3 | undefined {
  return ({ id }: { id: string }) =>
    id === next ? 1 as const : id === stable ? 2 as const : id === vs ? 3 as const : undefined;
}
export function Duel({ m, select }: { m: Model; select: Select }): VNode {
  const [change, set] = useState(0), { metrics, rank, vs, cells, label, values, ids } = m;
  const rival = label(vs), a = values(cells[next]), b = values(cells[vs]);
  const rows = metrics.map(({ i, higher }) => {
    const x = a[i]!, y = b[i]!, delta = (x / y - 1) * 100;
    return { i, x, y, delta, win: higher ? x > y : x < y };
  });
  const range = Math.max(...rows.map((row) => Math.abs(row.delta)), 1);
  const show = (v: number, i: number) => fmt(v, i === 4 ? 2 : v < 10 ? 1 : 0) + units[i];
  return (
    <div class='grid seven'>
      <Panel
        title={'NetScript-next vs. ' + rival}
        kind='duel'
        note={m.context}
        tools={
          <>
            <Switch
              label='Comparison view'
              options={['Pairs', 'Change']}
              current={change}
              change={set}
            />
            <Picker m={m} select={select} />
          </>
        }
        table={[
          ['Measure', 'NetScript-next', rival, 'Change'],
          ...rows.map((
            { i, x, y, delta },
          ) => [measures[i], fmt(x) + units[i], fmt(y) + units[i], fmt(delta, 1) + '%']),
        ]}
      >
        <p>
          <big>{rows.filter((r) => r.win).length} of {rows.length}</big>{' '}
          measures in favor of ns-next
        </p>
        {rows.map(({ i, x, y, delta, win }) => (
          <div key={i} class='pair' data-change={!!change} data-win={win}>
            <span>{change ? (delta < 0 ? fmt(delta, 1) + '%' : '') : show(x, i)}</span>
            <i
              aria-hidden='true'
              style={{
                '--amount': (change ? Math.max(0, -delta) / range : x / Math.max(x, y)) * 100 + '%',
              }}
            />
            <span>{measures[i]}</span>
            <i
              aria-hidden='true'
              style={{
                '--amount': (change ? Math.max(0, delta / range) : y / Math.max(x, y)) * 100 + '%',
              }}
            />
            <span>{change ? (delta >= 0 ? '+' + fmt(delta, 1) + '%' : '') : show(y, i)}</span>
          </div>
        ))}
      </Panel>
      <Panel
        title='Rank on each measure'
        note={'The rim is first of ' + ids.length + ' stacks'}
        table={[
          ['Measure', ...m.picks.map(label)],
          ...metrics.map(({ i, name }) => [
            name,
            ...m.picks.map((id) => rank(id, i)),
          ]),
        ]}
      >
        <Radar
          title='Rank on each measure'
          measures={metrics.map(({ i }) =>
            [
              'Requests/s',
              'p99 ≤ 100 ms',
              'p50',
              'p99',
              'CPU time',
              'Idle memory',
              'Peak memory',
              'Image',
            ][i]
          )}
          series={[next, vs, stable].map((id) => ({
            name: label(id),
            tone: focus(vs)({ id }),
            values: metrics.map(({ i }) => 1 - (rank(id, i) - 1) / ids.length),
            text: metrics.map(({ i }) => ordinal(rank(id, i))),
          }))}
        />
      </Panel>
    </div>
  );
}
export function Scaling({ m, select, cpu }: { m: Model; select: Select; cpu: number }): VNode {
  const { scaled, vs } = m;
  const sorted = [...scaled].sort((a, b) => b.gain - a.gain);
  const table = [
    ['Stack', '1 vCPU', '2 vCPU', '4 vCPU', 'Gain'],
    ...scaled.map((s) => [s.name, ...s.history, fmt(s.gain, 1) + '×']),
  ];
  const order = [...scaled].sort((a, b) => b.history[2] - a.history[2]);
  return (
    <div class='grid five'>
      <Panel
        title='Rank at each CPU budget'
        note={'Requests per second, ' + modes[+!m.full].toLowerCase()}
        table={table}
      >
        <p>
          <big>{ordinal(scaled.findIndex((s) => s.id === next) + 1)}</big> of {scaled.length}{' '}
          stacks at {cpu} vCPU
        </p>
        <div
          class='bump'
          onClick={(e) => {
            const item = (e.target as Element).closest('[data-i]');
            if (item) select(scaled[Number(item.getAttribute('data-i'))].id);
          }}
        >
          <Ranking
            title='Rank at each CPU budget'
            data={scaled}
            name='name'
            value={(s) => s.history[2]}
            history={(s) => s.history}
            labels={['1 vCPU', '4 vCPU']}
            focus={focus(vs)}
            form='bump'
          />
          <div class='endnames'>
            {order.map((s) => (
              <button
                type='button'
                data-tone={focus(vs)(s)}
                onClick={() => select(s.id)}
              >
                {s.name}
              </button>
            ))}
          </div>
        </div>
      </Panel>
      <Panel title='Gain from 1 to 4 vCPU' note='The dotted line is linear scaling' table={table}>
        <p>
          <big>{fmt(scaled.find((s) => s.id === next)!.gain, 1)}×</big>{' '}
          the requests per second of 1 vCPU, NetScript-next
        </p>
        <div class='gains'>
          {sorted.map((s) => {
            const y = s.history.map((v) => 100 - 22 * v / s.history[0]);
            const points = '0,' + y[0] + ' 33,' + y[1] + ' 100,' + y[2];
            return (
              <button type='button' data-tone={focus(vs)(s)} onClick={() => select(s.id)}>
                {s.name}
                <strong>{fmt(s.gain, 1)}×</strong>
                <svg viewBox='0 0 100 52' preserveAspectRatio='none' aria-hidden='true'>
                  <g transform='scale(1 .52)'>
                    <path d='M0 78L100 12' stroke='currentColor' stroke-dasharray='1 3' />
                    <polygon
                      points={'0,100 ' + points + ' 100,100'}
                      fill='var(--tone)'
                      opacity='.28'
                    />
                    <polyline points={points} stroke='var(--tone)' stroke-width='2' fill='none' />
                  </g>
                </svg>
              </button>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}

export function Web({ data, select, vs }: { data: Receipts; select: Select; vs: string }): VNode {
  const rows = data.web.map(([id, ...values]) => ({
    id: ({ 'Rails': 'rails', 'Next.js': 'nextjs' } as Record<string, string>)[id] ?? String(id),
    name: id === next ? 'ns-next' : String(id),
    v: values.map(Number),
  }));
  return (
    <div class='grid four'>
      {['Pages per second', 'JavaScript sent', 'Time to interactive'].map((title, i) => {
        const sorted = [...rows].sort((a, b) => (i ? 1 : -1) * (a.v[i] - b.v[i]));
        return (
          <Panel
            title={title}
            note={['1 vCPU, 16 connections', 'One square is 1 KB', 'Cold load'][i]}
            table={[
              ['Stack', title + ['', ' (KB)', ' (ms)'][i]],
              ...sorted.map((s) => [s.name, s.v[i]]),
            ]}
          >
            <div class={'web web' + i}>
              {sorted.map((s) => (
                <button
                  type='button'
                  data-tone={focus(vs)(s)}
                  onClick={() => select(s.id)}
                  style={{ '--size': s.v[i] / Math.max(...rows.map((r) => r.v[i])) * 100 + '%' }}
                >
                  <span>{s.name}</span>
                  {i === 1
                    ? (
                      <span class='squares' aria-hidden='true'>
                        {Array.from({ length: Math.round(s.v[1]) }, (_, j) => <i key={j} />)}
                      </span>
                    )
                    : <i />}
                  {fmt(s.v[i], i === 1 ? 2 : 0)}
                  {['', ' KB', ' ms'][i]}
                </button>
              ))}
            </div>
          </Panel>
        );
      })}
      <Panel title='Lighthouse performance' note='ns-next'>
        <Goal
          title='Lighthouse performance'
          value={data.lighthouse}
          goal={100}
          max={100}
          form='dial'
        />
        <div class='dial-label'>
          <span aria-hidden='true'>0</span>of 100<span aria-hidden='true'>100</span>
        </div>
      </Panel>
    </div>
  );
}
export function Runtimes({ data }: { data: Receipts }): VNode {
  const [at, set] = useState(0);
  const rows = data.runtimes.map(([name, ...values]) => ({
    name: String(name),
    values: values.map(Number),
  }));
  const points = rows.map((r) =>
    r.values.map((v, i) => {
      const axis = rows.map((r) => r.values[i]), min = Math.min(...axis), max = Math.max(...axis);
      return (i ? v - min : max - v) / (max - min) * 100;
    })
  );
  const text = (v: number, i: number) => fmt(v) + runtimeUnits[i];
  const table = [['Runtime', ...runtimeAxes], ...rows.map((r) => [r.name, ...r.values.map(text)])];
  return (
    <Panel
      kind='runtime'
      title='One Fresh app on five runtimes'
      note='1 vCPU, 16 connections. The better value is at the top of each axis.'
      table={table}
    >
      <Choice
        label='Runtime'
        value={rows[at].name}
        options={rows.map(({ name }) => [name, name] as const)}
        change={(name) => set(rows.findIndex((r) => r.name === name))}
      />
      <div class='axes'>
        <svg viewBox='0 0 100 100' preserveAspectRatio='none' aria-hidden='true'>
          {points.map((row, i) => (
            <polyline
              points={row.map((v, j) => j * 20 + ',' + v).join(' ')}
              vector-effect='non-scaling-stroke'
              stroke={at === i ? 'var(--sig)' : 'var(--edge)'}
              stroke-width={at === i ? 3 : 1}
              fill='none'
              onClick={() => set(i)}
            />
          ))}
        </svg>
        {runtimeAxes.map((name, j) => (
          <div>
            <span>{name}</span>
            <strong style={{ top: points[at][j] + '%' }}>{table[at + 1][j + 1]}</strong>
            {rows.map((row, i) => (
              <i
                key={row.name}
                data-active={i === at || undefined}
                style={{ '--value': points[i][j] + '%' }}
                title={row.name + ', ' + table[i + 1][j + 1]}
                onClick={() => set(i)}
              />
            ))}
          </div>
        ))}
      </div>
    </Panel>
  );
}

import { Fragment } from 'preact';
import type { NetscriptMarkName } from '@registry/lib/netscript-icons.ts';
import { Well } from './drawings/shapes.tsx';
import { useRef, useState } from 'preact/hooks';
import {
  type Arc,
  bands,
  type Boundary,
  type Entity,
  type Explorer,
  layers,
  type Point,
  type Relation,
  type Scenario,
  short,
  type Step,
} from '../content/explorer-model.ts';

export function Glyph({ name }: { name: string }): preact.VNode {
  return (
    <svg class='glyph' aria-hidden='true' width='18' height='18'>
      <use href={'#ex-' + name} width='18' height='18' />
    </svg>
  );
}
const moduleMarks: Record<string, NetscriptMarkName> = {
  fresh: 'pages',
  sdk: 'sdk',
  contracts: 'contracts',
  service: 'services',
  plugin: 'plugins',
  queue: 'queue',
  database: 'data',
  ai: 'agents',
  mcp: 'mcp',
  'plugin-workers': 'jobs',
  'plugin-sagas': 'sagas',
  'plugin-streams': 'streams',
  'plugin-triggers': 'triggers',
  'plugin-auth': 'auth',
  'plugin-notifications': 'notify',
  aspire: 'deploy',
  telemetry: 'telemetry',
  cli: 'cli',
  'fresh-ui-themes': 'themes',
};
const roleMarks: Record<string, NetscriptMarkName> = {
  Form: 'pages',
  Tool: 'agents',
  Job: 'jobs',
  Session: 'auth',
  Spans: 'telemetry',
  Task: 'jobs',
  Trace: 'deploy',
  Engine: 'agents',
  Web: 'pages',
  Registry: 'cli',
  Connector: 'jobs',
  Builder: 'plugins',
  Host: 'services',
  Backend: 'auth',
  Port: 'contracts',
  Directory: 'auth',
  Core: 'contracts',
};
function stepIcon(s: Step) {
  const mark = roleMarks[s.role] ?? moduleMarks[s.id];
  return mark ? '#ex-mark-' + mark : '#ex-file';
}

export function Switch<T extends string>(
  { items, value, change, label }: {
    items: Record<T, string>;
    value: T;
    change: (key: T) => void;
    label: string;
  },
): preact.VNode {
  return (
    <div role='group' aria-label={label} class='segments'>
      {(Object.keys(items) as T[]).map((k) => (
        <button
          key={k}
          type='button'
          class={k === value ? 'docs-raised' : ''}
          aria-pressed={k === value}
          onClick={() => change(k)}
        >
          {items[k]}
        </button>
      ))}
    </div>
  );
}
export function action(label: string, click: () => void): preact.JSX.IntrinsicElements['g'] {
  return {
    role: 'button',
    tabIndex: 0,
    'aria-label': label,
    onClick: click,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        click();
      }
    },
  };
}
export function Arrow(): preact.VNode {
  return (
    <defs>
      <marker
        id='arrow'
        viewBox='0 0 8 8'
        markerWidth='9'
        markerHeight='9'
        refX='7'
        refY='4'
        orient='auto'
        markerUnits='userSpaceOnUse'
      >
        <path d='M2 0L6 4L2 8' fill='none' stroke='context-stroke' stroke-width='2' />
      </marker>
    </defs>
  );
}
/** The map and path use the same eight-unit returns, two units from the face. */
function Plate({ width, height, active }: { width: number; height: number; active: boolean }) {
  return (
    <g class={active ? 'plate signal' : 'plate'}>
      <path
        d={`M-2 1v${height - 1}l-8 8v${1 - height}z`}
        fill='var(--docs-left, var(--ns-depth-left-quiet))'
      />
      <path
        d={`M0 ${height + 2}h${width}l-8 8h${-width}z`}
        fill='var(--docs-bottom, var(--ns-depth-bottom-quiet))'
      />
      <rect x='.5' y='.5' width={width - 1} height={height - 1} />
    </g>
  );
}

export function Focused({
  path,
  steps,
  edges,
  selected,
  edge,
  pick,
  inspect,
  separate,
  show,
  toggle,
}: {
  path: Scenario;
  steps: Step[];
  edges: Boundary[];
  selected: string;
  edge?: Boundary;
  pick: (s: Step) => void;
  inspect: (e: Boundary) => void;
  separate: boolean;
  show: string[];
  toggle: (s: string) => void;
}): preact.VNode {
  const placement = path.id === 'service-placement';
  const job = path.id === 'polyglot-task';
  const names = (id: string) => steps.find((s) => s.id === id)!.title;
  const main = steps.slice(0, 3);
  if (placement) main.splice(1, 2, steps[2], steps[3]);
  const transport = separate ? 'HTTP' : 'in process';
  const labels = job
    ? ['Application', 'Worker host', 'Output']
    : ['Application', 'Framework', 'Runtime'];
  return (
    <>
      <div class='panel wide'>
        <svg viewBox='0 0 884 680' aria-label={path.title}>
          <Arrow />
          <path
            class='rule'
            d={placement ? 'M0 64H884M218 64V680M652 64V680' : 'M0 64H884M282 64V680M602 64V680'}
          />
          {labels.map((label, i) => (
            <text
              key={label}
              class='mono'
              x={(placement ? [24, 252, 682] : [40, 321, 650])[i]}
              y='37'
            >
              0{i + 1} / {label.toUpperCase()}
            </text>
          ))}
          <g transform='translate(0 64)'>
            {placement
              ? (
                <>
                  <rect
                    class='box'
                    x='228'
                    y='210'
                    width={separate ? 171 : 412}
                    height='180'
                  />
                  <text class='mono' x='242' y='241'>WEB APP</text>
                  {separate && (
                    <>
                      <rect class='box' x='450' y='210' width='190' height='180' />
                      <text class='mono' x='466' y='241'>SERVICE HOST</text>
                    </>
                  )}
                  {!show.includes('telemetry') && (
                    <g transform='translate(244 457)'>
                      <g class='well'>
                        <Well x={0} y={0} width={388} height={80} />
                      </g>
                      <text class='mono' x='16' y='24'>CALLER</text>
                      <text class='mono' x='16' y='56'>
                        return client.invite(input, {'{ context }'});
                      </text>
                    </g>
                  )}
                </>
              )
              : (
                <>
                  <rect class='box' x='303' y='86' width='278' height='450' />
                  <text class='mono' x='323' y='116'>{job ? 'WORKER PROCESS' : 'FRAMEWORK'}</text>
                </>
              )}
            {edges.map((e) => {
              const [x, y] = e.point;
              const active = edge === e || (!edge && [e.from, e.to].includes(selected));
              const w = Math.max(64, e.verb.length * 8 + 10);
              return (
                <g
                  key={e.from + e.to}
                  class={active ? 'hot' : ''}
                  {...action(names(e.from) + ' ' + e.verb + ' ' + names(e.to), () => inspect(e))}
                >
                  <path class='hit' d={e.d} />
                  <path
                    class='wire'
                    marker-end='url(#arrow)'
                    d={e.d}
                    stroke-dasharray={e.verb === 'validates' ? '5 5' : undefined}
                  />
                  <rect
                    x={x - w / 2}
                    y={y - 14}
                    width={w}
                    height='28'
                    class={edge === e ? 'lit' : 'mask'}
                  />
                  <text text-anchor='middle' x={x} y={y + 5}>{e.verb}</text>
                  {e.verb === 'calls' && (
                    <text text-anchor='middle' class='mono transport' x={x} y={y + 58}>
                      {transport}
                    </text>
                  )}
                </g>
              );
            })}
            {steps.map((s) => (
              <g
                key={s.id}
                transform={`translate(${s.point[0] - s.width / 2} ${s.point[1] - 41})`}
                {...action(s.title, () => pick(s))}
                class={s.id === selected ? 'hot' : ''}
              >
                {s.role === 'Store'
                  ? (
                    <g class='well'>
                      <Well x={0} y={0} width={s.width} height={82} />
                    </g>
                  )
                  : <Plate width={s.width} height={82} active={s.id === selected} />}
                <use
                  x='14'
                  y='14'
                  width='18'
                  height='18'
                  href={stepIcon(s)}
                />
                <text x='40' y='28' class='mono'>{s.role.toUpperCase()}</text>
                <text x='15' y='59' font-size='15'>{s.title}</text>
              </g>
            ))}
          </g>
        </svg>
        {placement && (
          <div class='tools'>
            {['plugin-auth', 'telemetry'].map((key) => (
              <button
                key={key}
                type='button'
                class='docs-raised'
                aria-pressed={show.includes(key)}
                onClick={() => toggle(key)}
              >
                {show.includes(key) ? '− Hide' : '+ Show'}{' '}
                {key === 'plugin-auth' ? 'authentication' : key}
              </button>
            ))}
          </div>
        )}
        <div class='tools'>
          Selected path: {main.map((s) => s.id === 'form' ? 'Form' : s.title).join('   /   ')}
        </div>
      </div>
      <div class='rail'>
        <h2>Selected path</h2>
        <div class='panel'>
          {main.map((s, i) => {
            const link = edges.find((e) => e.from === main[i - 1]?.id && e.to === s.id);
            return (
              <Fragment key={s.id}>
                {link && (
                  <button
                    type='button'
                    class='verb'
                    aria-pressed={link === edge}
                    onClick={() => inspect(link)}
                  >
                    {link.verb} {link.verb === 'calls' && transport}
                  </button>
                )}
                <button
                  type='button'
                  class='step docs-raised'
                  aria-pressed={selected === s.id}
                  onClick={() => pick(s)}
                >
                  <i aria-hidden='true' />
                  {s.role === 'Form' ? 'Form' : s.title}
                  <span aria-hidden='true'>›</span>
                </button>
              </Fragment>
            );
          })}
        </div>
        <h2>Immediate connections</h2>
        {edges.filter((e) =>
          (e.from === selected || e.to === selected) &&
          !main.some((s, i) => s.id === e.from && main[i + 1]?.id === e.to)
        ).map((e) => (
          <button
            class='docs-raised'
            key={e.from + e.to}
            type='button'
            onClick={() => inspect(e)}
          >
            {e.verb === 'validates'
              ? 'Validates against contracts'
              : e.verb === 'enqueues'
              ? 'Enqueues work for Workers'
              : names(e.from) + ' ' + e.verb + ' ' + names(e.to)}
            <span aria-hidden='true'>›</span>
          </button>
        ))}
        <details>
          <summary>All connections</summary>
          {edges.map((e) => (
            <button key={e.from + e.to} type='button' onClick={() => inspect(e)}>
              {names(e.from)} {e.verb} {names(e.to)}
            </button>
          ))}
          {steps.filter((s) => !main.includes(s)).map((s) => (
            <button
              key={s.id}
              type='button'
              onClick={() => pick(s)}
            >
              {s.title}
            </button>
          ))}
        </details>
      </div>
    </>
  );
}

const clusters: [number, number, number, string, number, number][] = [
  [385, 299, 114, 'Contracts & service', 356, 184],
  [465, 108, 85, 'Plugins & host', 465, 36],
  [699, 241, 149, 'Execution & durability', 692, 82],
  [224, 143, 106, 'AI across the stack', 188, 37],
  [404, 536, 93, 'Identity & notifications', 402, 647],
  [154, 377, 116, 'Web, desktop & UI', 139, 523],
  [700, 534, 110, 'Operations & runtime', 702, 654],
];
function Orbit({ x, y, r }: { x: number; y: number; r: number }): preact.VNode {
  return (
    <g class='cluster'>
      <circle cx={x} cy={y} r={r} />
      <circle cx={x} cy={y} r={r * .71} stroke-dasharray='2 6' />
    </g>
  );
}
function Dot(
  { r = 10, selected = false }: { r?: number; selected?: boolean },
): preact.VNode {
  return (
    <>
      {selected && (
        <>
          <circle r='39' class='pulse' />
          <circle r='31' class='pulse' />
        </>
      )}
      <circle r={r + 6} class='halo' />
      <circle r={r} fill='currentColor' />
      {selected && <circle r='5' class='mask' />}
    </>
  );
}
export function useGraphZoom(): {
  gestures: preact.JSX.IntrinsicElements['svg'];
  controls: preact.VNode;
  transform: string;
} {
  const [zoom, setZoom] = useState(1), [pan, setPan] = useState<Point>([0, 0]);
  const drag = useRef<Point | undefined>(undefined);
  const gestures: preact.JSX.IntrinsicElements['svg'] = {
    onPointerDown(e) {
      if (!(e.target as Element).closest('[role=button]')) {
        drag.current = [e.clientX, e.clientY];
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    },
    onPointerUp: () => drag.current = undefined,
    onPointerCancel: () => drag.current = undefined,
    onPointerMove(e) {
      if (!drag.current) return;
      const k = 884 / e.currentTarget.clientWidth;
      setPan([
        pan[0] + (e.clientX - drag.current[0]) * k,
        pan[1] + (e.clientY - drag.current[1]) * k,
      ]);
      drag.current = [e.clientX, e.clientY];
    },
  };
  const reset = () => {
    setPan([0, 0]);
    setZoom(1);
  };
  const controls = (
    <div class='zoom'>
      <button type='button' aria-label='Zoom out' onClick={() => setZoom(Math.max(.6, zoom - .2))}>
        −
      </button>
      {Math.round(zoom * 100)}%
      <button type='button' aria-label='Zoom in' onClick={() => setZoom(Math.min(3, zoom + .2))}>
        +
      </button>
      <button type='button' onClick={reset}>Reset</button>
    </div>
  );
  return {
    gestures,
    controls,
    transform: `translate(${442 + pan[0]} ${338 + pan[1]}) scale(${zoom}) translate(-442 -338)`,
  };
}

export function Atlas({
  graph,
  network,
  route,
  scenario,
  entity,
  selected,
  pick,
  inspect,
  enabled,
  toggle,
  second,
  separate,
}: {
  graph: Explorer;
  network: boolean;
  route: string[];
  scenario: string;
  entity?: Entity;
  selected: string;
  pick: (id: string) => void;
  inspect: (e: Arc) => void;
  enabled: Relation[];
  toggle: (layer: Relation) => void;
  second: boolean;
  separate: boolean;
}): preact.VNode {
  const zoom = useGraphZoom();
  const arcs = graph.arcs.filter((e) => enabled.includes(e.kind));
  const neighbors = (ids: string[]) =>
    new Set(
      arcs.flatMap((a) => ids.includes(a.from) ? [a.to] : ids.includes(a.to) ? [a.from] : []),
    );
  const near = neighbors([selected]), far = neighbors([...near]);
  const active = (a: Arc) => {
    const i = route.indexOf(a.from), j = route.indexOf(a.to);
    if (i < 0 || j < 0) return false;
    if (entity) {
      return (a.from === selected || a.to === selected) && a.kind === (
            entity.kind === 'Contribution'
              ? 'Plugin contributions'
              : entity.kind === 'Guide'
              ? 'Doc links'
              : 'Package imports'
          );
    }
    if (scenario === 'service-placement' && network) {
      return a.kind === 'Runtime calls' &&
        ['fresh-sdk', 'sdk-service', 'service-plugin-workers', 'plugin-workers-queue'].includes(
          a.from + '-' + a.to,
        );
    }
    return a.scenarios?.includes(scenario) ?? false;
  };
  const lines = arcs.filter((a) =>
    active(a) || [a.from, a.to].includes(selected) ||
    second && (near.has(a.from) || near.has(a.to)) ||
    a.kind === 'Plugin contributions' && (network || a.to === a.from + '-core') ||
    network && a.kind === 'Runtime calls'
  );
  return (
    <div class='panel'>
      <div class={'filters ' + (network ? 'network' : '')}>
        {layers.map((k) => (
          <label key={k}>
            <input
              type='checkbox'
              checked={enabled.includes(k)}
              onChange={() => toggle(k)}
            />
            {k}
          </label>
        ))}
      </div>
      <svg
        class='wide'
        viewBox={network ? '0 0 884 676' : '0 0 884 925'}
        aria-label={network ? 'Network graph' : 'System map'}
        {...network ? zoom.gestures : {}}
      >
        <Arrow />
        <g transform={network ? zoom.transform : undefined}>
          {network
            ? clusters.map(([x, y, r, title, tx, ty]) => (
              <Fragment key={title}>
                <Orbit x={x} y={y} r={r} />
                <text class='cluster-name' x={tx} y={ty} text-anchor='middle'>{title}</text>
              </Fragment>
            ))
            : bands.map((name, i) => (
              <g key={name} transform={`translate(0 ${[0, 113, 293, 447, 554, 707, 814][i]})`}>
                <path class='rule' d='M0 0H884' />
                <text x='55' y='29' class='mono'>0{i + 1}</text>
                <text x='89' y='30' font-size='17'>{name}</text>
              </g>
            ))}
          {lines.sort((a, b) => Number(active(a)) - Number(active(b))).map((a) => {
            const d = network ? a.curve : a.line;
            return (
              <g
                key={a.from + a.to + a.kind}
                class={active(a) ? 'hot' : [a.from, a.to].includes(selected) ? 'warm' : 'quiet'}
                {...action(a.from + ' ' + a.verb + ' ' + a.to, () => inspect(a))}
              >
                <path
                  id={network && active(a) ? 'track-' + a.from + '-' + a.to : undefined}
                  class='hit'
                  d={d}
                />
                <path
                  class='wire'
                  d={d}
                  marker-end={!network && active(a) ? 'url(#arrow)' : undefined}
                  stroke-dasharray={({
                    'Runtime calls': '',
                    'Package imports': '2 4',
                    'Plugin contributions': '6 5',
                    'Doc links': '9 3 2 3',
                  })[a.kind]}
                />
                {network && active(a) && (
                  <text class='direction' text-anchor='middle' dy='5'>
                    <textPath href={'#track-' + a.from + '-' + a.to} startOffset='49%'>➜</textPath>
                  </text>
                )}
                <title>{a.from} {a.verb} {a.to}</title>
              </g>
            );
          })}
          {graph.modules.map((m) => {
            const is = m.id === selected,
              on = entity
                ? route.includes(m.id)
                : lines.some((a) => active(a) && (a.from === m.id || a.to === m.id));
            const [x, y] = network ? m.orbit : m.map;
            const [dx, dy] = m.label ?? [0, -20];
            const name = short(m.id);
            const mark = moduleMarks[m.id];
            const icon = mark ? '#ex-mark-' + mark : m.plugin ? '#ex-plug' : undefined;
            const offset = (network ? m.plugin : icon) ? 10 : 0;
            return (
              <g
                key={m.id}
                transform={`translate(${x} ${y})`}
                class={is || on
                  ? 'hot'
                  : near.has(m.id)
                  ? 'warm'
                  : far.has(m.id) && second
                  ? 'far'
                  : ''}
                {...action(m.name, () => pick(m.id))}
              >
                <title>{m.name}</title>
                {network
                  ? (
                    <>
                      {on || is
                        ? <Dot r={is ? 17 : 11} selected={is} />
                        : <circle class='node' r={near.has(m.id) ? 9 : 6} />}
                      <circle r='15' fill='transparent' />
                      {m.label && m.plugin && (
                        <use
                          href='#ex-plug'
                          x={dx - name.length * 4 - 10}
                          y={dy - 14}
                          width='16'
                          height='16'
                        />
                      )}
                      {m.label && (
                        <text class='caption' x={dx + offset} y={dy} text-anchor='middle'>
                          {name}
                        </text>
                      )}
                    </>
                  )
                  : (
                    <>
                      <g transform={`translate(${-m.width / 2} -16)`}>
                        <Plate width={m.width} height={30} active={is || on} />
                      </g>
                      {icon && (
                        <use
                          href={icon}
                          x={-name.length * 4 - 10}
                          y='-8'
                          width='16'
                          height='16'
                        />
                      )}
                      <text class='mono' x={offset} y='5' text-anchor='middle'>{name}</text>
                    </>
                  )}
              </g>
            );
          })}
          {network && route.includes('plugin-ai') && enabled.includes('Runtime calls') &&
            [[172, 193], [344, 109], [538, 122], [661, 235]].map(([x, y], i) => (
              <g key={x} transform={`translate(${x} ${y})`} class='hot'>
                <circle class='lit' r='11' />
                <text class='mono' text-anchor='middle' y='4'>{i + 1}</text>
              </g>
            ))}
          {!network && (
            <g class='subpaths'>
              <text class='mono' x='466' y='480'>SUBPATHS</text>
              <text class='mono' x='466' y='516'>
                charts/a2ui<tspan dx='40'>fresh/ai/sandbox</tspan>
              </text>
            </g>
          )}
          {network && route.includes('sdk') && (
            <text class='caption' x='369' y='342'>{separate ? 'HTTP' : 'in process'}</text>
          )}
        </g>
      </svg>
      <div class='rail'>
        {bands.map((name, i) => (
          <details
            key={name}
            open={graph.modules.some((m) => m.id === selected && m.band === i)}
          >
            <summary>{name}</summary>
            {graph.modules.filter((m) => m.band === i).map((m) => (
              <button
                key={m.id}
                type='button'
                aria-pressed={m.id === selected}
                onClick={() => pick(m.id)}
              >
                {m.name}
              </button>
            ))}
          </details>
        ))}
      </div>
      {network && (
        <div class='tools wide'>
          <span class='key'>
            <span>
              <i class='dot' />Active route
            </span>
            <span>
              <i class='dot' />1-hop neighbor
            </span>
            <span>
              <i class='dot' />2-hop neighbor
            </span>
            <span>
              <Glyph name='plug' />Plugin connector
            </span>
          </span>
          {zoom.controls}
        </div>
      )}
    </div>
  );
}

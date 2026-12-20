import type { VNode } from 'preact';
import { COLOURS } from './shapes.tsx';
import {
  type ArchitectureDrawing,
  architectureFigures,
  type RequestTrace,
} from '../../content/drawings.ts';

const stages = {
  operation: [
    ['Contract', 'orders.ts', 'Yours'],
    ['Handler', 'get.ts', 'Yours'],
    ['Service index', 'mod.ts', 'Entry added'],
    ['Registry', 'registry.ts', 'Generated'],
  ],
  'failure-windows': [
    ['Before commit', 'Roll back', 'No outbox row'],
    ['DB commit', 'Store intent', 'Row + outbox'],
    ['Worker lease', 'Deliver', 'Lease expires'],
    ['Redelivery', 'Use same key', 'Deduplicated'],
  ],
  'plugin-install': [
    ['Core package', 'plugin-*-core', 'Define hooks'],
    ['Connector', 'plugins/name', 'Declare'],
    ['Validator', 'composition', 'Check names'],
    ['Host registry', 'generated', 'Load services'],
  ],
  'chat-resume': [
    ['Stream log', 'offset 41', 'Append'],
    ['SSR + live', 'offset 42', 'Project'],
    ['Approval', 'tool call', 'Resume'],
    ['New writer', 'epoch 8', 'Block epoch 7'],
  ],
} as const;

const flows = {
  layers: ['Contracts', 'Packages', 'Plugins', 'Host & Runtime'],
  'identity-flow': ['Session', 'Directory', 'Service', 'Notification'],
  'render-flow': ['Request', 'Page loader', 'QueryIsland', 'Partial'],
};

const { text: ink, muted } = COLOURS;
const signal = 'var(--ns-accent-text)';
const rule = 'var(--ns-border-strong)';

function wire(x: number, y: number, end: number, bottom = y, color = signal) {
  return (
    <g fill={color}>
      <line x1={x} y1={y} x2={end} y2={bottom} stroke={color} stroke-width='1.5' />
      <rect x={x - 3} y={y - 3} width='6' height='6' />
      <rect x={end - 3} y={bottom - 3} width='6' height='6' />
    </g>
  );
}

function box(x: number, y: number, width: number, title: string, detail: string, active = false) {
  return (
    <g transform={`translate(${x} ${y})`} text-anchor='middle'>
      <rect
        width={width}
        height='58'
        rx='6'
        fill={active ? 'var(--ns-accent-subtle)' : COLOURS.page}
        stroke={active ? signal : rule}
      />
      <text x={width / 2} y='24' font-size='15' font-weight='500' fill={active ? signal : ink}>
        {title}
      </text>
      <text x={width / 2} y='43' class='diagram-mono'>{detail}</text>
    </g>
  );
}

function placement(phone: boolean) {
  const start = phone ? 0 : 126;
  const right = phone ? 316 : 668;
  const w = phone ? 110 : 156;
  const middle = (start + right) / 2;
  const gap = phone ? 24 : 38;
  return [false, true].map((http, i) => (
    <g key={i} transform={`translate(0 ${(phone ? 32 : 4) + i * (phone ? 148 : 96)})`}>
      <text class='diagram-mono' y={phone ? -12 : 12}>{http ? '02   HTTP' : '01   LOCAL'}</text>
      <g stroke={muted} fill='none' stroke-dasharray='4 4'>
        {http
          ? (
            <>
              <rect x={start + 1} width={middle - start - gap - 1} height='78' rx='8' />
              <rect x={middle + gap} width={middle - start - gap - 1} height='78' rx='8' />
            </>
          )
          : <rect x={start + 1} width={right - start - 2} height='78' rx='8' />}
      </g>
      {box(start + 9, 10, w, 'SDK client', 'orders.get')}
      {box(right - w - 9, 10, w, 'Orders', 'ServiceApp', true)}
      {wire(start + w + 9, 39, right - w - 9)}
      {!phone && (
        <text class='diagram-mono' x={middle} y='25' text-anchor='middle' fill={signal}>
          {http ? 'HTTP' : 'call'}
        </text>
      )}
      {phone && (
        <text y='98'>
          {http ? 'Aspire resolves the service URL.' : 'Dispatch inside the web process.'}
        </text>
      )}
    </g>
  ));
}

function sequence(id: keyof typeof stages, phone: boolean) {
  const failure = id === 'failure-windows';
  return (
    <>
      {phone
        ? wire(6, 34, 6, 274, rule)
        : failure && <line x1='334' x2='334' y1='0' y2='146' stroke={rule} />}
      {stages[id].map(([title, detail, action], i) => {
        const x = i * 172;
        const active = i === 1;
        const color = active ? signal : muted;
        return phone
          ? (
            <g key={title} transform={`translate(0 ${i * 80})`}>
              <rect x='2' y='30' width='8' height='8' fill={active ? signal : ink} />
              <text x='25' y='28' font-size='16' fill={ink} font-weight='500'>{title}</text>
              <text class='diagram-mono' x='25' y='50'>{detail}</text>
              <text x='315' y='28' text-anchor='end' fill={color}>{action}</text>
              {i < 3 && <line x1='25' x2='316' y1='72' y2='72' stroke='var(--ns-border)' />}
            </g>
          )
          : (
            <g key={title}>
              <text class='diagram-mono' x={x} y='22' fill={color}>0{i + 1}</text>
              {box(x, 48, 151, title, detail, active)}
              {i < 3 && wire(x + 151, 77, x + 172, 77, color)}
              <text x={x + 75} text-anchor='middle' y='136'>{action}</text>
            </g>
          );
      })}
      {!phone && id === 'operation' && (
        <text y='183' class='diagram-mono'>Input type → Handler → Service → Typed client</text>
      )}
      {!phone && failure && (
        <g class='diagram-mono'>
          <text y='176'>A Transaction</text>
          <text x='348' y='176'>B Delivery</text>
        </g>
      )}
      {!phone && id === 'chat-resume' && (
        <>
          {wire(4, 159, 664)}
          <text class='diagram-mono' fill={signal} y='183'>Replay from the saved offset</text>
        </>
      )}
    </>
  );
}

function timeline(trace: RequestTrace, phone: boolean) {
  const first = trace.spans[0];
  const offset = (ns: string) => Number(BigInt(ns) - BigInt(first.start)) / 1e6;
  const duration = offset(first.end);
  const scale = (phone ? 314 : 388) / duration;
  const time = new Date(Number(BigInt(first.start) / 1000000n)).toISOString().slice(11, 23);
  return (
    <>
      <g class='diagram-mono'>
        <text y='17'>{time} UTC</text>
        <text x={phone ? 315 : 668} y='17' text-anchor='end' fill={signal}>
          {duration.toFixed(2)} ms
        </text>
      </g>
      {trace.spans.map(({ service, request, start, end }, i) => {
        const from = offset(start);
        const color = i === 2 ? signal : muted;
        return (
          <g key={start} transform={`translate(0 ${56 + i * (phone ? 62 : 34)})`}>
            <text fill={i === 2 ? signal : ink}>{service}</text>
            <text class='diagram-mono' x='94'>{request}</text>
            <text class='diagram-mono' x={phone ? 315 : 266} text-anchor='end'>
              +{from ? from.toFixed(2) : 0} ms
            </text>
            <rect
              fill={color}
              x={(phone ? 1 : 280) + from * scale}
              y={phone ? 12 : -10}
              width={(offset(end) - from) * scale}
              height='12'
              rx='2'
            />
          </g>
        );
      })}
    </>
  );
}

function RuntimeTask() {
  return (
    <>
      <div class='task-runtimes'>
        <svg data-size='phone' viewBox='0 0 316 100' aria-label='Worker task queue' role='img'>
          {box(1, 1, 314, 'Worker', 'task queue')}
          {wire(158, 59, 158, 96)}
        </svg>
        <svg data-size='desktop' viewBox='0 0 212 64' aria-label='Worker task queue' role='img'>
          {box(1, 3, 150, 'Worker', 'task queue')}
          {wire(151, 32, 209)}
        </svg>
        <div>
          {['deno', 'python', 'dotnet', 'shell', 'powershell', 'cmd', 'executable'].map((name) => (
            <span key={name} data-active={name === 'python' || undefined}>{name}</span>
          ))}
        </div>
      </div>
      <dl class='task-details'>
        <dt>Deno only</dt>
        <dd>Permissions omitted → --allow-all</dd>
        <dt>Traceparent</dt>
        <dd>Worker span → subprocess</dd>
        <dt>Stdout</dt>
        <dd>Last line → JSON object</dd>
      </dl>
    </>
  );
}

function picture(drawing: ArchitectureDrawing, phone: boolean) {
  const id = drawing.figure;
  let height: number;
  let content;
  let description: string;
  if (id === 'service-placement') {
    height = phone ? 288 : 190;
    description =
      'One process dispatches the SDK call locally. Two processes exchange the same request over HTTP.';
    content = placement(phone);
  } else if (id === 'request-trace') {
    height = phone ? 340 : 202;
    description = drawing.trace.spans.map((span) => span.service + ' ' + span.request).join(', ');
    content = timeline(drawing.trace, phone);
  } else if (id === 'layers' || id === 'identity-flow' || id === 'render-flow') {
    height = phone ? 158 : 76;
    description = flows[id].join(', ');
    content = flows[id].map((title, i) => {
      const x = phone ? 4 : 4 + i * 166;
      const y = phone ? 18 + i * 40 : 36;
      const color = i === 1 ? signal : ink;
      return (
        <g key={title}>
          {i < 3 && wire(x, y, phone ? x : x + 166, phone ? y + 40 : y, i === 1 ? signal : rule)}
          <rect x={x - 4} y={y - 4} width='8' height='8' fill={color} />
          <text class='diagram-mono' x={phone ? 24 : x} y={phone ? y + 4 : 13}>0{i + 1}</text>
          <text x={phone ? 62 : x} y={phone ? y + 5 : 66} font-size='16' fill={color}>{title}</text>
        </g>
      );
    });
  } else if (id !== 'polyglot-task') {
    height = phone ? 306 : id === 'plugin-install' ? 150 : 192;
    description = stages[id].map((stage) => stage.join(', ')).join('. ');
    content = sequence(id, phone);
  } else return null;
  return (
    <svg
      data-size={phone ? 'phone' : 'desktop'}
      viewBox={`0 0 ${phone ? 316 : 668} ${height}`}
      role='img'
      aria-label={architectureFigures[id] + '. ' + description}
    >
      {content}
    </svg>
  );
}

/** Diagrams are server rendered. Container width selects the reading direction. */
export function ArchitectureDiagram({ drawing }: { drawing: ArchitectureDrawing }): VNode {
  const id = drawing.figure;
  const number = Object.keys(architectureFigures).indexOf(id) + 1;
  return (
    <div class='architecture-diagram' data-figure={id}>
      {number <= 7 && (
        <div class='diagram-heading'>
          <span>FIG 0{number}</span>
          {architectureFigures[id]}
        </div>
      )}
      {id === 'polyglot-task'
        ? <RuntimeTask />
        : <>{picture(drawing, false)}{picture(drawing, true)}</>}
    </div>
  );
}

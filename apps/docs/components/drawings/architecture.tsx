import type { VNode } from 'preact';
import { Box, COLOURS, Well } from './shapes.tsx';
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
    ['Redelivery', 'Use same key', 'One effect'],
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
const signal = 'var(--ns-depth-left-signal)';
const rule = COLOURS.edge;

function wire(x: number, y: number, end: number, bottom = y, color = signal) {
  return (
    <g fill={color}>
      <line x1={x} y1={y} x2={end} y2={bottom} stroke={color} stroke-width='2' />
      <rect rx='0' x={x - 4} y={y - 4} width='8' height='8' />
      <rect rx='0' x={end - 4} y={bottom - 4} width='8' height='8' />
    </g>
  );
}

function Node({ x, y, width, title, detail, active, store }: {
  x: number;
  y: number;
  width: number;
  title: string;
  detail: string;
  active?: boolean;
  store?: boolean;
}) {
  const face = { x: 0, y: 0, width, height: 60 };
  return (
    <g transform={`translate(${x} ${y})`} text-anchor='middle'>
      {store ? <Well {...face} depth={3} /> : (
        <Box
          {...face}
          depth={8}
          side={active ? 'signal' : 'quiet'}
          fill={COLOURS.plate}
          stroke={active ? COLOURS.signal : rule}
        />
      )}
      <text x={width / 2} y='26' font-size='15' font-weight='500' fill={active ? signal : ink}>
        {title}
      </text>
      <text x={width / 2} y='46' class='diagram-mono'>{detail}</text>
    </g>
  );
}

function placement(phone: boolean) {
  const start = phone ? 0 : 125;
  const right = phone ? 316 : 668;
  const width = phone ? 112 : 154;
  const client = start + (phone ? 11 : 14);
  const service = right - width - 10;
  const middle = (client + width + service) / 2;
  const gap = phone ? 19 : 31;
  return [false, true].map((http, i) => (
    <g key={i} transform={`translate(0 ${(phone ? 34 : 1) + i * (phone ? 165 : 92)})`}>
      <text class='diagram-mono' y={phone ? -17 : 14} xmlSpace='preserve'>
        {http ? '02   HTTP' : '01   LOCAL'}
      </text>
      <g stroke={COLOURS.control} fill='none' stroke-dasharray='4 4'>
        {http
          ? (
            <>
              <rect rx='0' x={start + 1} width={middle - start - gap - 1} height='80' />
              <rect rx='0' x={middle + gap} width={right - middle - gap - 1} height='80' />
            </>
          )
          : <rect rx='0' x={start + 1} width={right - start - 2} height='80' />}
      </g>
      <Node x={client} y={6} width={width} title='SDK client' detail='orders.get' />
      <Node x={service} y={6} width={width} title='Orders' detail='ServiceApp' active />
      {wire(client + width, 40, service)}
      <text class='diagram-mono' x={middle} y='26' text-anchor='middle' fill={signal}>
        {http ? 'HTTP' : 'call'}
      </text>
      {phone && (
        <text class='diagram-mono' y='105'>
          {http ? 'Aspire resolves the service URL.' : 'Dispatch inside the web process.'}
        </text>
      )}
    </g>
  ));
}

/** Connector declarations enter the validator before the host imports the generated registry. */
function PluginWiring() {
  return (
    <g transform='translate(72 0)' stroke={muted} fill='none' aria-hidden='true'>
      <rect rx='0' width='524' height='172' fill={COLOURS.page} stroke='none' />
      <rect rx='0' x='131' y='19' width='258' height='149' stroke-dasharray='4 4' />
      <path d='M78 71H110V45H201V58M201 117V149H334V142M229 106H265V127H315M354 127H408V106H435M468 130V149H406V128' />
      <g fill={COLOURS.plate}>
        <path d='M36 55H61L70 64V102H36ZM41 60H66L75 69V107H41ZM46 65H71L80 74V113H46ZM71 65V74H80' />
        <path d='M174 58H229V121H174ZM182 66H221V79H182ZM182 100H221V113H182Z' />
        <path d='M315 39H328V33H340V39H354V72H315ZM315 111H354V143H315Z' />
        <path d='M435 59H500V130H435Z' />
      </g>
      <path d='M54 85H71M54 91H67M54 97H63M190 69V76M195 69V76M202 73H215M190 103V110M195 103V110M202 107H215M321 120H329L338 133H347M321 133H329L338 120H347M442 106H452V113H463V98H474V106H492' />
      <g stroke={signal}>
        <path d='M80 87H174M229 81H266V55H315M354 55H408V81H435M442 81H454V73H465V87H476V78H492' />
        <path d='M182 83H221V96H182ZM190 86V93M195 86V93M202 90H215M328 51H341V60H328ZM334 46V51M334 60V65' />
        {[[80, 87], [174, 87], [229, 81], [315, 55], [354, 55], [435, 81]].map(([x, y]) => (
          <rect key={x} rx='0' x={x - 2} y={y - 2} width='4' height='4' fill={signal} />
        ))}
      </g>
    </g>
  );
}

function sequence(id: keyof typeof stages, phone: boolean) {
  const failure = id === 'failure-windows';
  const plugin = id === 'plugin-install';
  const y = plugin ? 172 : 52;
  const end = phone ? 316 : 668;
  const note = phone ? 364 : 190;
  return (
    <>
      {phone
        ? <line x1='9' x2='9' y1='36' y2='294' stroke={rule} stroke-width='2' />
        : plugin
        ? <PluginWiring />
        : failure && <line x1='334' x2='334' y1='0' y2='164' stroke={COLOURS.line} />}
      {stages[id].map(([title, detail, action], i) => {
        const x = Math.round(i * (668 - 150) / 3);
        const active = i === 1;
        const color = active ? signal : muted;
        const phase = failure && (i === 0 || i === 2);
        return phone
          ? (
            <g key={title} transform={`translate(0 ${i * 86})`}>
              {active && <line x1='9' x2='9' y1='36' y2='122' stroke={signal} stroke-width='2' />}
              <rect rx='0' x='5' y='32' width='8' height='8' fill={active ? signal : ink} />
              {phase && (
                <text x='32' y='12' class='diagram-mono'>
                  {i ? 'B  Delivery' : 'A  Transaction'}
                </text>
              )}
              <text x='32' y='36' font-size='16' fill={ink} font-weight='500'>{title}</text>
              <text class='diagram-mono' x='32' y='59'>{detail}</text>
              <text x='315' y='36' text-anchor='end' fill={color}>{action}</text>
              {i < 3 && <line x1='32' x2='316' y1='74' y2='74' stroke={COLOURS.line} />}
            </g>
          )
          : (
            <g key={title}>
              {!plugin && <text class='diagram-mono' x={x} y='25' fill={color}>0{i + 1}</text>}
              <Node
                x={x}
                y={y}
                width={150}
                title={title}
                detail={detail}
                active={active}
                store={(failure && active) || (id === 'chat-resume' && i === 0)}
              />
              {!plugin && i < 3 && wire(x + 150, y + 30, x + 173, y + 30, color)}
              <text x={x + 75} text-anchor='middle' y={y + 90}>{action}</text>
            </g>
          );
      })}
      {id === 'operation' && (
        <>
          <line x2={end} y1={note - 24} y2={note - 24} stroke={COLOURS.line} />
          <text
            y={note}
            class='diagram-mono'
            xmlSpace='preserve'
            textLength={phone ? 312 : undefined}
          >
            {phone
              ? 'Input type → handler → service → typed client'
              : 'Input type   →   handler   →   service   →   typed client'}
          </text>
        </>
      )}
      {!phone && failure && (
        <g class='diagram-mono'>
          <text y='179'>
            A<tspan x='30'>Transaction</tspan>
          </text>
          <text x='346' y='179'>
            B<tspan x='376'>Delivery</tspan>
          </text>
        </g>
      )}
      {id === 'chat-resume' && (
        <>
          {wire(4, note - 22, end - 4)}
          <text class='diagram-mono' fill={signal} y={note}>Replay from the saved offset</text>
        </>
      )}
    </>
  );
}

function timeline(trace: RequestTrace, phone: boolean) {
  const first = trace.spans[0];
  const offset = (ns: string) => Number(BigInt(ns) - BigInt(first.start)) / 1e6;
  const duration = offset(first.end);
  const width = phone ? 314 : 390;
  const x = phone ? 1 : 278;
  const y = phone ? 12 : -10;
  const scale = width / duration;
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
            <rect rx='0' x={x} y={y} width={width} height='12' fill={ink} opacity='0.06' />
            <rect
              fill={color}
              x={x + from * scale}
              y={y}
              width={(offset(end) - from) * scale}
              height='12'
              rx='0'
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
        <svg data-size='phone' viewBox='0 0 316 104' aria-label='Worker task queue' role='img'>
          <Node x={0} y={0} width={316} title='Worker' detail='task queue' />
          {wire(158, 60, 158, 92)}
        </svg>
        <svg data-size='desktop' viewBox='0 0 214 84' aria-label='Worker task queue' role='img'>
          <Node x={0} y={13} width={150} title='Worker' detail='task queue' />
          {wire(150, 43, 214)}
        </svg>
        <div>
          {['deno', 'python', 'dotnet', 'shell', 'powershell', 'cmd', 'executable'].map((name) => (
            <span
              key={name}
              class={name === 'python' ? 'docs-raised' : undefined}
              data-active={name === 'python' || undefined}
            >
              {name}
            </span>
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
    height = phone ? 318 : 180;
    description =
      'One process dispatches the SDK call locally. Two processes exchange the same request over HTTP.';
    content = placement(phone);
  } else if (id === 'request-trace') {
    height = phone ? 340 : 202;
    description = drawing.trace.spans.map((span) => span.service + ' ' + span.request).join(', ') +
      '. Trace ' + drawing.trace.traceId.slice(0, 8);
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
          {(!phone || i < 3) && (
            <line
              x1={x}
              y1={y}
              x2={phone ? x : x + 160}
              y2={phone ? y + 40 : y}
              stroke={i === 1 ? signal : COLOURS.line}
              stroke-width='2'
            />
          )}
          {!phone && i < 3 && <text x={x + 132} y='66'>→</text>}
          <rect rx='0' x={x - 4} y={y - 4} width='8' height='8' fill={color} />
          <text class='diagram-mono' x={phone ? 24 : x} y={phone ? y + 4 : 13}>0{i + 1}</text>
          <text x={phone ? 62 : x} y={phone ? y + 5 : 66} font-size='16' fill={color}>{title}</text>
        </g>
      );
    });
  } else if (id !== 'polyglot-task') {
    height = phone
      ? (id === 'operation' || id === 'chat-resume' ? 372 : 326)
      : id === 'plugin-install'
      ? 270
      : 198;
    description = stages[id].map((stage) => stage.join(', ')).join('. ');
    if (id === 'chat-resume') description += '. Replay from the saved offset.';
    if (id === 'failure-windows') description += '. Transaction, then delivery.';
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
    <div
      class={number <= 7 ? 'architecture-diagram' : 'architecture-diagram docs-raised'}
      data-figure={id}
    >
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

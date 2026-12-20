import type { VNode } from 'preact';
import { Box, COLOURS, Drawing, type DrawingSize, Label, Well } from './shapes.tsx';

interface Columns {
  readonly size: DrawingSize;
  /** Width of the drawing, of a column and the start of each of the three columns. */
  readonly width: number;
  readonly column: number;
  readonly starts: readonly [number, number, number];
  readonly call: string;
}

const WIDE: Columns = {
  size: 'medium',
  width: 620,
  column: 182,
  starts: [8, 221, 434],
  call: 'Function call',
};
const PHONE: Columns = {
  size: 'phone',
  width: 358,
  column: 104,
  starts: [8, 129, 250],
  call: 'Call',
};

const LABELS = {
  inside: 'The members service runs inside my-app-web, and the form calls it as a function. The ' +
    'service writes to the queue and the database. The workers process reads the queue.',
  own:
    'The members service runs on its own server, and the form in my-app-web calls it over HTTP. ' +
    'The service writes to the queue and the database. The workers process reads the queue.',
};

/** Where the members service runs, and the parts that stay the same. */
export function PlacementDrawing({ place }: { place: 'inside' | 'own' }): VNode {
  return (
    <>
      {[WIDE, PHONE].map((columns) => (
        <Drawing
          key={columns.size}
          size={columns.size}
          width={columns.width}
          height={234}
          label={LABELS[place]}
        >
          {place === 'inside' ? <Inside {...columns} /> : <OwnServer {...columns} />}
          <Stores {...columns} />
        </Drawing>
      ))}
    </>
  );
}

function Inside({ column, starts: [left, , right], call }: Columns): VNode {
  const [form, service] = [left + 16, right - 14];
  return (
    <>
      <Box
        x={left}
        y={2}
        width={right + column - left}
        height={92}
        side='quiet'
        fill={COLOURS.plate}
        stroke={COLOURS.control}
      />
      <Label x={left + 14} y={26} size={13} code>my-app-web</Label>
      <Well x={form} y={38} width={column} height={42} />
      <Label x={form + 12} y={64} size={13}>Form</Label>
      <rect x={service} y={38} width={column} height={42} fill={COLOURS.text} />
      <Label x={service + 12} y={64} size={13} fill={COLOURS.onText} code>members</Label>
      <Arrow from={form + column + 6} to={service - 8} y={59} label={call} />
    </>
  );
}

function OwnServer({ column, starts: [left, , right] }: Columns): VNode {
  return (
    <>
      <Box
        x={left}
        y={2}
        width={column}
        height={92}
        side='quiet'
        fill={COLOURS.plate}
        stroke={COLOURS.control}
      />
      <Label x={left + 14} y={30} size={13} code>my-app-web</Label>
      <Label x={left + 14} y={54} size={13} fill={COLOURS.muted}>Form</Label>
      <Box x={right} y={2} width={column} height={92} side='ink' fill={COLOURS.text} />
      <Label x={right + 14} y={30} size={13} fill={COLOURS.onText} code>members</Label>
      <Label x={right + 14} y={54} size={13} fill={COLOURS.onText}>Handler</Label>
      <Arrow from={left + column + 6} to={right - 10} y={48} label='HTTP' />
    </>
  );
}

/** The call from the form to the service. */
function Arrow(
  { from, to, y, label }: { from: number; to: number; y: number; label: string },
): VNode {
  return (
    <>
      <path d={`M${from} ${y}H${to - 6}`} stroke={COLOURS.text} stroke-width={1.5} />
      <path d={`M${to - 8} ${y - 5}l8 5l-8 5z`} fill={COLOURS.text} />
      <Label x={(from + to) / 2} y={y - 11} size={13} strong at='middle'>{label}</Label>
    </>
  );
}

/** The queue, the database and the worker. They are the same in both drawings. */
function Stores({ column, starts: [worker, queue, database] }: Columns): VNode {
  const toQueue = queue + column / 2;
  const toDatabase = database + (column > 150 ? 109 : 70);
  return (
    <>
      <path
        d={`M${toDatabase - 36} 102V130H${toQueue}V160M${toDatabase} 102V160M${queue - 6} 199H${
          worker + column + 14
        }`}
        stroke={COLOURS.edge}
        stroke-width={1.5}
      />
      <path
        d={`M${toQueue - 5} 159h10l-5 8zM${toDatabase - 5} 159h10l-5 8zM${
          worker + column + 17
        } 194l-8 5l8 5z`}
        fill={COLOURS.edge}
      />
      <Box
        x={worker}
        y={172}
        width={column}
        height={54}
        side='quiet'
        fill={COLOURS.plate}
        stroke={COLOURS.control}
      />
      <Label x={worker + 14} y={204} size={13} code>workers</Label>
      <Well x={queue} y={172} width={column} height={54} />
      <Label x={queue + 14} y={204} size={14}>Queue</Label>
      <Well x={database} y={172} width={column} height={54} />
      <Label x={database + 14} y={204} size={14}>Database</Label>
    </>
  );
}

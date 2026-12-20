import type { VNode } from 'preact';
import type { CrashTimes } from '../../content/drawings.ts';
import { Box, COLOURS, Diamond, Drawing, type DrawingSize, Label } from './shapes.tsx';

export interface CrashDrawingProps {
  readonly times: CrashTimes;
  /** What receives the two requests. */
  readonly receiver: string;
  /** True where the drawing has the width of the whole page. */
  readonly full?: boolean;
}

/**
 * Where each event is, as a part of the time axis. The two runs take a tenth of a second and the
 * time between them a minute, so the axis has a break.
 */
const AT = {
  started: 0.0713,
  request: 0.2647,
  killed: 0.3398,
  gap: 0.5601,
  expired: 0.6699,
  claimed: 0.709,
  secondRequest: 0.869,
  finished: 1,
};

/** A job whose worker stops, from the first request to the end of the second run. */
export function CrashDrawing({ times, receiver, full }: CrashDrawingProps): VNode {
  const label = `The first worker starts after ${times.started}, sends its request and is killed ` +
    `after ${times.killed}. The message stays in the queue. Its lease of ${times.lease} expires, ` +
    `and ${times.gap} after the kill a second worker claims the message. It sends the same key, ` +
    `so there is no second email. The job finishes after ${times.finished}.`;
  const common = { times, receiver, label };
  return (
    <>
      {full && <Rows {...common} size='full' width={1392} />}
      <Rows {...common} size='wide' width={1128} />
      <Rows {...common} size='large' width={900} />
      <Columns {...common} />
    </>
  );
}

interface AxisProps extends CrashDrawingProps {
  readonly label: string;
}

/** The time goes to the right. */
function Rows(
  { times, receiver, label, size, width }: AxisProps & { size: DrawingSize; width: number },
): VNode {
  const start = 132;
  const length = width - start - (size === 'full' ? 126.8 : 114);
  const x = (part: keyof typeof AT) => Math.round((start + AT[part] * length) * 10) / 10;
  const marks = [
    [x('started'), times.started],
    [x('killed'), times.killed],
    [x('claimed'), times.claimed],
    [x('finished'), times.finished],
  ] as const;
  const gap = x('gap');
  return (
    <Drawing size={size} width={width} height={310} label={label}>
      {marks.map(([at, time]) => (
        <g key={time}>
          <Label x={at} y={12} fill={COLOURS.subtle} at='middle'>{time}</Label>
          <path d={`M${at} 20V304`} stroke={COLOURS.line} />
        </g>
      ))}
      {['Queue', 'Lease', 'Worker A', 'Worker B', receiver].map((name, index) => (
        <g key={name}>
          <Label x={0} y={52 + index * 54} size={14} strong>{name}</Label>
          {index < 4 && <path d={`M0 ${82 + index * 54}H${width}`} stroke={COLOURS.line} />}
        </g>
      ))}
      <Box
        x={start}
        y={40}
        width={length}
        height={14}
        side='ink'
        fill={COLOURS.text}
      />
      <Label x={142} y={51} fill={COLOURS.onText} strong>Message</Label>
      <Label x={x('finished') + 12} y={52} size={13} fill={COLOURS.muted}>Acknowledged</Label>
      <Lease x={x('started')} to={x('expired')} name={`Worker A, ${times.lease}`} />
      <path d={`M${x('expired')} 90V112`} stroke={COLOURS.error} stroke-width={2} />
      <Label x={x('expired') - 6} y={122} fill={COLOURS.error} strong at='end'>Expires</Label>
      <Lease x={x('claimed')} to={x('finished')} name={`Worker B, ${times.lease}`} />
      <Box
        x={x('started')}
        y={146}
        width={x('killed') - x('started')}
        height={20}
        side='ink'
        fill={COLOURS.text}
      />
      <Label x={x('started') + 10} y={160.5} fill={COLOURS.onText} strong>sendInvitation</Label>
      <Cross x={x('killed') + 6} y={149} />
      <Label x={x('killed') + 30} y={161} size={13} fill={COLOURS.error} strong>
        Process killed
      </Label>
      <Box
        x={x('claimed')}
        y={200}
        width={x('finished') - x('claimed')}
        height={20}
        side='signal'
        fill={COLOURS.signal}
      />
      <Label x={x('claimed') + 10} y={214.5} fill={COLOURS.onSignal} strong>sendInvitation</Label>
      <Dots d={`M${x('request')} 172V250`} stroke={COLOURS.text} />
      <Dots d={`M${x('secondRequest')} 226V250`} stroke={COLOURS.signal} />
      <Diamond x={x('request')} y={262} fill={COLOURS.text} />
      <Label x={x('request')} y={288} strong at='middle'>First request</Label>
      <Label x={x('request')} y={304} fill={COLOURS.muted} at='middle'>Email sent</Label>
      <Diamond x={x('secondRequest')} y={262} fill={COLOURS.signal} />
      <Label x={x('secondRequest')} y={288} strong at='middle'>Same key</Label>
      <Label x={x('secondRequest')} y={304} fill={COLOURS.muted} at='middle'>
        No second email
      </Label>
      <path d={`M${gap - 1} 22h10l-8 282h-10z`} fill={COLOURS.page} />
      <path d={`M${gap - 1} 22l-8 282M${gap + 9} 22l-8 282`} stroke={COLOURS.edge} />
      <Label x={gap + 4} y={12} strong at='middle'>{times.gap}</Label>
    </Drawing>
  );
}

function Lease({ x, to, name }: { x: number; to: number; name: string }): VNode {
  return (
    <>
      <rect
        x={x + 0.5}
        y={96.5}
        width={to - x - 1}
        height={9}
        fill={COLOURS.track}
        stroke={COLOURS.edge}
      />
      <Label x={x + 2} y={122} fill={COLOURS.muted}>{name}</Label>
    </>
  );
}

/** The time goes down, for a narrow screen. */
function Columns({ times, receiver, label }: AxisProps): VNode {
  const marks = [
    [46, times.started],
    [150, times.killed],
    [288, times.claimed],
    [398, times.finished],
  ] as const;
  return (
    <Drawing size='phone' width={358} height={412} label={label}>
      {['Queue', 'Worker A', 'Worker B', receiver].map((name, index) => (
        <Label key={name} x={50 + index * 78.5} y={16} size={13} strong>{name}</Label>
      ))}
      {marks.map(([y, time]) => (
        <g key={time}>
          <path d={`M44 ${y}H358`} stroke={COLOURS.line} />
          <Label x={0} y={y + 4} fill={COLOURS.subtle}>{time}</Label>
        </g>
      ))}
      <Box x={54} y={34} width={18} height={364} side='ink' fill={COLOURS.text} />
      {[[46.5, 205], [288.5, 109]].map(([y, height]) => (
        <rect
          key={y}
          x={84.5}
          y={y}
          width={11}
          height={height}
          fill={COLOURS.track}
          stroke={COLOURS.edge}
        />
      ))}
      <path d='M80 252h20' stroke={COLOURS.error} stroke-width={2} />
      <Label x={0} y={0} fill={COLOURS.muted} transform='translate(110 50) rotate(90)'>
        Lease, {times.lease}
      </Label>
      <Box x={132.5} y={46} width={34} height={104} side='ink' fill={COLOURS.text} />
      <Cross x={141.5} y={161} />
      <Label x={130.5} y={195} size={13} fill={COLOURS.error} strong>Killed</Label>
      <Box x={211} y={288} width={34} height={110} side='signal' fill={COLOURS.signal} />
      <Dots d='M170.5 118H287.5' stroke={COLOURS.text} />
      <Diamond x={297.5} y={118} fill={COLOURS.text} />
      <Label x={285.5} y={144} strong>Request</Label>
      <Label x={285.5} y={160} fill={COLOURS.muted}>Sent</Label>
      <Dots d='M249 340H287.5' stroke={COLOURS.signal} />
      <Diamond x={297.5} y={340} fill={COLOURS.signal} />
      <Label x={285.5} y={366} strong>Same key</Label>
      <Label x={285.5} y={382} fill={COLOURS.muted}>Not sent</Label>
      <path d='M40 225L358 213V223L40 235Z' fill={COLOURS.page} />
      <path d='M40 225L358 213M40 235L358 223' stroke={COLOURS.edge} />
      <Label x={0} y={234} strong>{times.gap}</Label>
    </Drawing>
  );
}

function Cross({ x, y }: { x: number; y: number }): VNode {
  return <path d={`M${x} ${y}l14 14m0 -14l-14 14`} stroke={COLOURS.error} stroke-width={3} />;
}

function Dots({ d, stroke }: { d: string; stroke: string }): VNode {
  return <path d={d} stroke={stroke} stroke-width={1.5} stroke-dasharray='2 4' />;
}

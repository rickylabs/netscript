/** The shapes and colours that the drawings share. A theme value changes with the scheme. */
import type { ComponentChildren, VNode } from 'preact';

export const COLOURS = {
  text: 'var(--ns-fg)',
  muted: 'var(--ns-muted-fg)',
  subtle: 'var(--ns-depth-subtle)',
  onText: 'var(--ns-inverse-fg)',
  page: 'var(--ns-bg)',
  plate: 'var(--ns-depth-plate)',
  well: 'var(--ns-depth-well)',
  wall: 'var(--ns-depth-wall-top)',
  track: 'var(--ns-depth-track)',
  control: 'var(--ns-depth-control)',
  edge: 'var(--ns-depth-edge)',
  line: 'var(--ns-depth-line)',
  error: 'var(--ns-destructive-text)',
  signal: 'var(--ns-brand)',
  onSignal: 'var(--ns-brand-fg)',
  bar: 'var(--ns-plot-bar)',
} as const;

/** The colours of the left and the lower side of a raised shape. */
const SIDES = {
  quiet: ['var(--ns-depth-left-quiet)', 'var(--ns-depth-bottom-quiet)'],
  ink: ['var(--ns-plot-stable-left)', 'var(--ns-plot-stable-bottom)'],
  signal: ['var(--ns-plot-next-left)', 'var(--ns-depth-bottom-signal)'],
} as const;

/** The space that a drawing needs. `assets/parts/drawing.css` shows the one that fits. */
export type DrawingSize = 'phone' | 'medium' | 'large' | 'wide' | 'full';

export interface DrawingProps {
  readonly size: DrawingSize;
  readonly width: number;
  readonly height: number;
  readonly label: string;
  readonly children: ComponentChildren;
}

export function Drawing({ size, width, height, label, children }: DrawingProps): VNode {
  return (
    <svg
      data-size={size}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role='img'
      aria-label={label}
    >
      {children}
    </svg>
  );
}

interface Place {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BoxProps extends Place {
  readonly side: keyof typeof SIDES;
  /** Size of the two 45-degree returns, in drawing units. */
  readonly depth?: number;
  readonly fill: string;
  readonly stroke?: string;
}

/** A raised shape: its face with a side at the left and one below. */
export function Box({ x, y, width, height, side, fill, stroke, depth = 4 }: BoxProps): VNode {
  const [left, bottom] = SIDES[side];
  const gap = depth / 4;
  const inset = stroke ? 0.5 : 0;
  return (
    <>
      <path d={`M${x - gap} ${y}v${height}l-${depth} ${depth}v${-height}z`} fill={left} />
      <path d={`M${x} ${y + height + gap}h${width}l-${depth} ${depth}h${-width}z`} fill={bottom} />
      <rect
        rx='0'
        x={x + inset}
        y={y + inset}
        width={width - 2 * inset}
        height={height - 2 * inset}
        fill={fill}
        stroke={stroke}
      />
    </>
  );
}

/** A shape that lies lower than the page. */
export function Well({ x, y, width, height, depth = 1 }: Place & { depth?: number }): VNode {
  return (
    <>
      <rect rx='0' x={x} y={y} width={width} height={height} fill={COLOURS.well} />
      {depth > 1 && (
        <path
          d={`M${x + 0.5} ${y}v${height - 0.5}h${width - 0.5}`}
          fill='none'
          stroke='var(--ns-depth-well-edge)'
        />
      )}
      <path d={`M${x} ${y}h${width}l-${depth} ${depth}H${x}z`} fill={COLOURS.wall} />
      <path
        d={`M${x + width} ${y}v${height}h-${depth}V${y + depth}z`}
        fill={depth === 1 ? COLOURS.wall : 'var(--ns-depth-wall-right)'}
      />
    </>
  );
}

export interface LabelProps {
  readonly x: number;
  readonly y: number;
  readonly fill?: string;
  readonly size?: number;
  readonly strong?: boolean;
  readonly code?: boolean;
  readonly at?: 'middle' | 'end';
  readonly transform?: string;
  readonly children: ComponentChildren;
}

export function Label(
  { fill = COLOURS.text, size = 12, strong, code, at, ...props }: LabelProps,
): VNode {
  return (
    <text
      {...props}
      fill={fill}
      font-size={size}
      font-weight={strong ? 500 : undefined}
      class={code ? 'docs-drawing__code' : undefined}
      text-anchor={at}
    />
  );
}

/** A point on a line. */
export function Diamond({ x, y, fill }: { x: number; y: number; fill: string }): VNode {
  return <path d={`M${x} ${y - 9}l9 9l-9 9l-9 -9z`} fill={fill} />;
}

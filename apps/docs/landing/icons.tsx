/**
 * One set of icons: a grid of 24, one stroke, round ends. The sun and the moon are solid bodies.
 * Icons are decoration, so the names are on their buttons.
 */
import type { ComponentChildren, CSSProperties, JSX } from 'preact';

const PATHS = {
  apply: 'M5 12.8L9.8 17.5L19 7',
  close: 'M6 6L18 18M18 6L6 18',
  down: 'M6 9.5L12 15.5L18 9.5',
  leave: 'M6.5 17.5L17.5 6.5M8.7 6.5H17.5V15.3',
  maximize:
    'M8 5.5H16A2.5 2.5 0 0 1 18.5 8V16A2.5 2.5 0 0 1 16 18.5H8A2.5 2.5 0 0 1 5.5 16V8A2.5 2.5 0 0 1 8 5.5Z',
  menu: 'M4 8.5H20M4 15.5H20',
  minimize: 'M6 12H18',
  next: 'M9.5 6L15.5 12L9.5 18',
  previous: 'M14.5 6L8.5 12L14.5 18',
  reload: 'M20 4.2V8.7H15.5M19.6 8.6A8 8 0 1 0 20 12.6',
} as const;

const SUN_RAYS =
  'M12 2.6V4.4M12 19.6V21.4M2.6 12H4.4M19.6 12H21.4M5.35 5.35L6.6 6.6M17.4 17.4L18.65 18.65' +
  'M5.35 18.65L6.6 17.4M17.4 6.6L18.65 5.35';
const TOOL =
  'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.1-3.1a6 6 0 0 1-8 8L6.3 20.7a2.1 2.1 0 0 1' +
  '-3-3l6.5-6.5a6 6 0 0 1 8-8z';

interface IconProps {
  children: ComponentChildren;
  style?: CSSProperties;
}

export function Icon({ children, style }: IconProps): JSX.Element {
  return <svg viewBox='0 0 24 24' aria-hidden='true' style={style}>{children}</svg>;
}

export function LineIcon({ name, style }: {
  name: keyof typeof PATHS;
  style?: CSSProperties;
}): JSX.Element {
  return (
    <Icon style={style}>
      <path d={PATHS[name]} />
    </Icon>
  );
}

export function CopyIcon(): JSX.Element {
  return (
    <Icon>
      <rect x='8.75' y='8.75' width='11.5' height='11.5' rx='3' />
      <path d='M15.25 5.9A2.4 2.4 0 0 0 12.85 3.75H6.15A2.4 2.4 0 0 0 3.75 6.15V12.85A2.4 2.4 0 0 0 5.9 15.25' />
    </Icon>
  );
}

export function SearchIcon(): JSX.Element {
  return (
    <Icon>
      <circle cx='10.8' cy='10.8' r='6.6' />
      <path d='M15.7 15.7L20.3 20.3' />
    </Icon>
  );
}

export function ToolIcon(): JSX.Element {
  return (
    <Icon>
      <path d={TOOL} />
    </Icon>
  );
}

export function SunIcon(): JSX.Element {
  return (
    <Icon>
      <circle class='full' cx='12' cy='12' r='4' />
      <path d={SUN_RAYS} />
    </Icon>
  );
}

export function MoonIcon(): JSX.Element {
  return (
    <Icon>
      <path class='full' d='M20.3 14.6A8.6 8.6 0 1 1 9.4 3.7A6.9 6.9 0 0 0 20.3 14.6Z' />
    </Icon>
  );
}

/** An icon that turns into another one while the script sets `data-on`. */
export function SwapIcon({ children }: { children: [JSX.Element, JSX.Element] }): JSX.Element {
  return <span class='swap'>{children}</span>;
}

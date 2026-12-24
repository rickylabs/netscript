/** The icons of the builder, in the line of the landing page. */
import type { VNode } from 'preact';

const PATHS = {
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  redo: ['m15 14 5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
  shuffle: [
    'm18 14 4 4-4 4',
    'm18 2 4 4-4 4',
    'M2 18h1.9a4 4 0 0 0 3.3-1.7l5.6-8.6A4 4 0 0 1 16.1 6H22',
    'M2 6h1.9a4 4 0 0 1 3.5 2',
    'M22 18h-6a4 4 0 0 1-3.3-1.8l-.4-.6',
  ],
  full: [
    'M8 3H5a2 2 0 0 0-2 2v3',
    'M21 8V5a2 2 0 0 0-2-2h-3',
    'M3 16v3a2 2 0 0 0 2 2h3',
    'M16 21h3a2 2 0 0 0 2-2v-3',
  ],
  close: ['M6 6l12 12M18 6 6 18'],
  left: ['m15 18-6-6 6-6'],
  right: ['m9 18 6-6-6-6'],
  down: ['m6 9 6 6 6-6'],
  search: ['m21 21-4.3-4.3', 'M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z'],
  copy: [
    'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z',
    'M4 15V4a1 1 0 0 1 1-1h10',
  ],
  check: ['M4 12.5 9.5 18 20 6.5'],
  download: ['M12 4v11', 'm7 11 5 5 5-5', 'M5 20h14'],
  file: ['M12 20V9', 'm7 13 5-5 5 5', 'M5 4h14'],
  phone: [
    'M8 2.5h8a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2z',
    'M10.5 18.5h3',
  ],
  half: ['M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0z', 'M12 3.5v17M15 4.2v15.6M18 6.2v11.6'],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 21 }: { name: IconName; size?: number }): VNode {
  return (
    <svg viewBox='0 0 24 24' width={size} height={size} aria-hidden='true'>
      {PATHS[name].map((path) => <path key={path} d={path} />)}
    </svg>
  );
}

/** A lock, open or closed. */
export function Lock({ on }: { on: boolean }): VNode {
  return (
    <svg class='lock' viewBox='0 0 24 24' width='19' height='19' aria-hidden='true'>
      <path d={on ? 'M8 11V8a4 4 0 0 1 8 0v3' : 'M8 11V7a4 4 0 0 1 7.6-1.7'} />
      <path class={on ? 'full' : undefined} d='M5.5 11h13v9h-13z' />
    </svg>
  );
}

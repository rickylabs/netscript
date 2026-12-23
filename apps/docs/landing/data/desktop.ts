/** The desktop app: what its three lines of code do, and what a window costs. */

/** Text next to a line of the sample, by the name of the line. */
export const DESKTOP_LINES: Readonly<Record<string, string>> = {
  host: 'The data folder and the credentials of this user',
  service: 'The same service, inside the app',
  render: 'Preact components, drawn on the GPU',
};

export interface WindowKind {
  readonly name: string;
  readonly processes: number;
  /** Memory of the window and its service in MB. Memory that processes share counts once. */
  readonly memory: number;
}

export const WINDOW_KINDS: readonly WindowKind[] = [
  { name: 'Drawn on the GPU', processes: 1, memory: 282 },
  { name: 'System web view', processes: 3, memory: 402 },
  { name: 'Bundled Chromium', processes: 8, memory: 412 },
];

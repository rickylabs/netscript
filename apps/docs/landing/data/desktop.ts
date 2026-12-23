/** The desktop app: what its three lines of code do. */

/** Text next to a line of the sample, by the name of the line. */
export const DESKTOP_LINES: Readonly<Record<string, string>> = {
  host: 'The data folder and the credentials of this user',
  service: 'The same service, inside the app',
  render: 'Preact components, drawn on the GPU',
};

/** What a window with its service costs. */
export interface WindowKind {
  readonly name: string;
  readonly processes: number;
  /** Memory in MB. Memory that processes share counts once. */
  readonly memory: number;
  /** Time in ms until the window shows its data. */
  readonly start: number;
}

/**
 * Icons and marks of the NetScript theme, for `IconProvider` and the `iconSet` prop of `Icon`.
 *
 * `NETSCRIPT_ICONS` holds 96 icons on a grid of 24 units with square joints. It also answers to the
 * built-in icon names, so every component of the registry draws the icons of the theme.
 * `NETSCRIPT_MARKS` holds the signs for the parts of NetScript on a grid of 32 units. Draw a mark at
 * 32 px or more and an icon below that size.
 *
 * A mark has a face in the color of the text and two sides. The sides are gray, and the class or
 * style of an element around it can set `--ns-mark-left` and `--ns-mark-bottom`:
 *
 * ```css
 * .current {
 *   --ns-mark-left: var(--ns-depth-left-signal);
 *   --ns-mark-bottom: var(--ns-depth-bottom-signal);
 * }
 * ```
 *
 * @module
 */
import {
  defineIconSet,
  ICON_SETS,
  type IconGlyphDefinition,
  type IconSet,
} from '@netscript/fresh-ui/primitives';

/** Draws the sides first and the face above them, in the color of the text. */
function mark([face, left, bottom]: readonly [string, string, string]): IconGlyphDefinition {
  const parts = [
    { path: left, fill: 'var(--ns-mark-left, var(--ns-depth-left-quiet))' },
    { path: bottom, fill: 'var(--ns-mark-bottom, var(--ns-depth-bottom-quiet))' },
    { path: face, fill: undefined },
  ].filter(({ path }) => path !== '');
  return {
    paths: parts.map(({ path }) => path),
    fills: parts.map(({ fill }) => fill),
    filled: true,
  };
}

const ICONS = {
  search: ['M4 4h11v11H4zM15 15l5.5 5.5'],
  copy: ['M9 9h11v11H9zM15 9V4H4v11h5'],
  check: ['M4 12.5l5 5L20 6.5'],
  x: ['M5 5l14 14M19 5L5 19'],
  plus: ['M12 4v16M4 12h16'],
  minus: ['M4 12h16'],
  menu: ['M3 6h18M3 12h18M3 18h18'],
  'chevron-right': ['M9 5l7 7-7 7'],
  'chevron-down': ['M5 9l7 7 7-7'],
  'chevron-left': ['M15 5l-7 7 7 7'],
  'chevron-up': ['M5 15l7-7 7 7'],
  chevrons: ['M7 9l5-5 5 5M7 15l5 5 5-5'],
  'arrow-right': ['M4 12h15M13 5.5l6.5 6.5-6.5 6.5'],
  'arrow-left': ['M20 12H5M11 5.5L4.5 12l6.5 6.5'],
  'arrow-up': ['M12 20V5M5.5 11L12 4.5l6.5 6.5'],
  'arrow-down': ['M12 4v15M5.5 13l6.5 6.5 6.5-6.5'],
  'arrow-out': ['M6 18L18 6M8 6h10v10'],
  enter: ['M20 5v9H5M10 8.5L4.5 14l5.5 5.5'],
  external: ['M13 4h7v7M20 4l-9 9M9 5H4v15h15v-5'],
  download: ['M12 3v12M6.5 9.5L12 15l5.5-5.5M4 20h16'],
  upload: ['M12 16V4M6.5 9.5L12 4l5.5 5.5M4 20h16'],
  undo: ['M9 5l-5 5 5 5M4 10h16v9h-7'],
  refresh: ['M4 10V5h14v6M20 14v5H6v-6M14.5 8L18 11.5 21.5 8M9.5 16L6 12.5 2.5 16'],
  light: ['M12 7l5 5-5 5-5-5zM12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22'],
  dark: ['M14 3.5A8.5 8.5 0 1 0 20.5 14 7.5 7.5 0 0 1 14 3.5z'],
  theme: ['M4 4h16v16H4zM12 4v16M12 8l4-4M12 14l8-8M13 20l7-7'],
  file: ['M5 3h9l5 5v13H5zM14 3v5h5'],
  'file-code': ['M5 3h9l5 5v13H5zM14 3v5h5M10.5 12L8 14.5l2.5 2.5M13.5 12l2.5 2.5-2.5 2.5'],
  'file-text': ['M5 3h9l5 5v13H5zM14 3v5h5M8.5 13h7M8.5 17h7'],
  folder: ['M3 5h7l2.5 3H21v11H3z'],
  'folder-open': ['M3 19V5h7l2.5 3H19v3M3 19l3.5-8H22l-3.5 8z'],
  owned: ['M4 20l1-5L16 4l4 4L9 19zM13.5 6.5l4 4'],
  generated: ['M5 11h14v10H5zM8 11V3.5h8V11'],
  guidance: ['M5 3h14v18H5zM9 8h6M9 12h6M9 16h3'],
  book: ['M12 6v15M12 6L9.5 4H3v14h6.5L12 21M12 6l2.5-2H21v14h-6.5L12 21'],
  terminal: ['M3 4h18v16H3zM7 9l3 3-3 3M12.5 15.5H17'],
  prompt: ['M5 6l6 6-6 6M12.5 18.5H20'],
  code: ['M8.5 6L3 12l5.5 6M15.5 6L21 12l-5.5 6'],
  braces: ['M9 4H6.5v6L4 12l2.5 2v6H9M15 4h2.5v6L20 12l-2.5 2v6H15'],
  brackets: ['M9 4H5v16h4M15 4h4v16h-4'],
  function: ['M4 4h16v16H4zM15 7.5h-2.5L11 17H8.5M8.5 11.5h5.5'],
  type: ['M4 4h16v16H4zM8 8.5h8M12 8.5v8'],
  interface: ['M4 4h16v16H4zM9.5 8h5M9.5 16h5M12 8v8'],
  constant: ['M4 4h16v16H4zM15.5 8.5h-7v7h7'],
  property: ['M3 8h8v8H3zM11 12h10M17.5 12v4'],
  error: ['M4 4h16v16H4zM9 9l6 6M15 9l-6 6'],
  package: ['M12 2.5L20.5 7v10L12 21.5 3.5 17V7zM3.5 7l8.5 4.5L20.5 7M12 11.5v10'],
  layers: ['M12 2.5l9 4.8-9 4.8-9-4.8zM3 12l9 4.8 9-4.8M3 16.7l9 4.8 9-4.8'],
  server: ['M4 4h16v6.5H4zM4 13.5h16V20H4zM7.5 7.25h1.5M7.5 16.75h1.5'],
  database: ['M4 4h16v16H4zM4 9.3h16M4 14.7h16'],
  globe: [
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c-4.6 5-4.6 13 0 18M12 3c4.6 5 4.6 13 0 18',
  ],
  clock: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5.5h4'],
  timer: ['M5 6h14v15H5zM12 10v4.5M9 2.5h6'],
  bell: ['M6 17V5h12v12M3 17h18M10 20.5h4'],
  bot: ['M4 8h16v12H4zM12 8V3.5M9 12.5v3M15 12.5v3'],
  chat: ['M4 4h16v12h-8l-4 4.5V16H4z'],
  key: ['M4 4h8v8H4zM12 12l8.5 8.5M16 16l3-3'],
  shield: ['M12 2.5l8 3V12l-8 9.5L4 12V5.5zM8.5 11l2.5 2.5L15.5 9'],
  zap: ['M13.5 2.5l-9 11H11l-1 8 9.5-11.5H13z'],
  activity: ['M2.5 12H7l3-8 4.5 16 2.5-8h4.5'],
  workflow: ['M3 4h7v6H3zM14 14h7v6h-7zM6.5 10v7H14'],
  branch: ['M4 3h4v4H4zM4 17h4v4H4zM16 3h4v4h-4zM6 7v10M18 7v4L6 15'],
  stream: ['M8 5h13M3 10h13M8 15h13M3 20h13'],
  queue: ['M3 9h4v11H3zM10 9h4v11h-4zM17 3h4v11h-4z'],
  span: ['M3 5h18M7 11h10M12 17h9'],
  gate: ['M4 3v18M20 3v18M4 12h5M15 12h5'],
  island: ['M3 4h18v16H3zM8 12h8v4H8z'],
  plug: ['M8 3v5M16 3v5M5 8h14v5l-4 4H9l-4-4zM12 17v4.5'],
  link: ['M10 7H4v10h6M14 7h6v10h-6M8.5 12h7'],
  route: ['M3 17h4v4H3zM17 3h4v4h-4zM7 19h12v-7H5V5h12'],
  settings: ['M4 7h9M18 7h2M13 4.5h5v5h-5zM4 17h2M11 17h9M6 14.5h5v5H6z'],
  info: ['M4 4h16v16H4zM12 11v5.5M12 7v1.2'],
  tip: ['M7 3.5h10v8l-3 4h-4l-3-4zM9.5 19.5h5'],
  warning: ['M12 3.5L21.5 20h-19zM12 10v4.5M12 16.6v1.2'],
  danger: ['M8.5 3h7L21 8.5v7L15.5 21h-7L3 15.5v-7zM12 7.5V13M12 15.4v1.2'],
  preview: ['M8.5 3h7M10 3v6L4 20.5h16L14 9V3M7.2 14.5h9.6'],
  done: ['M4 4h16v16H4zM8 12.5l3 3 5.5-6.5'],
  eye: ['M2.5 12L7 6.5h10l4.5 5.5-4.5 5.5H7zM10 10h4v4h-4z'],
  play: ['M6 4l14 8-14 8z'],
  pause: ['M8 4v16M16 4v16'],
  'panel-right': ['M3 4h18v16H3zM14.5 4v16'],
  'panel-left': ['M3 4h18v16H3zM9.5 4v16'],
  pin: ['M8 3h8v7l3 4H5l3-4zM12 14v7'],
  list: ['M8 6h13M8 12h13M8 18h13M3 6h1.5M3 12h1.5M3 18h1.5'],
  hash: ['M9.5 3l-2 18M16.5 3l-2 18M4 8.5h17M3 15.5h17'],
  table: ['M3 4h18v16H3zM3 9.5h18M9.5 9.5V20'],
  image: ['M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M15.5 8h1.5'],
  quote: ['M4 5h6.5v7L7 17M13.5 5H20v7l-3.500 5'],
  yes: ['M3 11h4v10H3zM7 11l5-8h2v6h7l-2 12H7'],
  no: ['M3 3h4v10H3zM7 13l5 8h2v-6h7L19 3H7'],
  offline: ['M5 15v5M11 10v10M17 7.5V4M17 20v-2M3 3l18 18'],
  repo: ['M5 3h14v18H5zM5 16.500h14M9 3v13.500'],
  version: ['M3 3h9l9 9-9 9-9-9zM7.500 7.500h1'],
  more: ['M4 12h1.500M11.250 12h1.500M18.500 12H20'],
  compare: ['M3 4h7v16H3zM14 4h7v16h-7'],
  cloud: ['M3 12l4-4 5-4 6 5 3 4v6H3z'],
} as const;

/** Face, left side and bottom side of each mark. */
const MARKS = {
  signal: [
    'M26.75 16.75L26.75 0L31.25 0L31.25 27.25L26.75 27.25L10 10.5L10 27.25L5.5 27.25L5.5 0L10 0Z',
    'M3.75 27.75L0.75 30.75L0.75 4.75L3.75 1.75ZM25 12.57L22 9.57L22 4.75L25 1.75Z',
    'M5.25 32L2 32L5 29L8.25 29ZM26.5 32L23.25 32L26.25 29L29.5 29ZM24.12 28.12L21.12 31.12L11.71 21.71L11.71 15.71Z',
  ],
  contracts: [
    'M13.4 4.5L10 4.5L10 22.75L13.4 22.75L13.4 27.25L5.5 27.25L5.5 0L13.4 0ZM31.25 27.25L23.35 27.25L23.35 22.75L26.75 22.75L26.75 4.5L23.35 4.5L23.35 0L31.25 0ZM21.4 16.6L15.4 16.6L15.4 10.6L21.4 10.6Z',
    'M21.6 27.75L18.6 30.75L18.6 27.5L21.6 24.5ZM3.75 27.75L0.75 30.75L0.75 4.75L3.75 1.75ZM25 21.04L23.11 21.04L23.11 9.38L25 7.5ZM13.65 17.1L11.71 19.04L11.71 14.29L13.65 12.35ZM21.6 5L18.6 8L18.6 4.75L21.6 1.75Z',
    'M8.65 32L2 32L5 29L11.65 29ZM26.5 32L19.85 32L22.85 29L29.5 29ZM16.96 21.04L12.21 21.04L14.9 18.35L19.65 18.35Z',
  ],
  services: [
    'M31.25 27.25L5.5 27.25L5.5 15.75L31.25 15.75ZM10 19.75L10 23.25L18 23.25L18 19.75ZM24 19.75L24 23.25L27.25 23.25L27.25 19.75ZM31.25 11.5L5.5 11.5L5.5 0L31.25 0ZM10 4L10 7.5L18 7.5L18 4ZM24 4L24 7.5L27.25 7.5L27.25 4Z',
    'M3.75 27.75L0.75 30.75L0.75 20.5L3.75 17.5ZM3.75 12L0.75 15L0.75 4.75L3.75 1.75Z',
    'M26.5 32L2 32L5 29L29.5 29Z',
  ],
  sdk: [
    'M31.25 27.25L26.75 27.25L26.75 0L31.25 0ZM21.78 13.6L8.59 26.79L5.41 23.61L15.42 13.6L5.41 3.59L8.59 0.41Z',
    'M22 30.75L22 15.81L24.21 13.6L22 11.39L22 4.75L25 1.75L25 27.75Z',
    'M26.5 32L23.25 32L26.25 29L29.5 29ZM6.84 28.54L3.84 31.54L0.66 28.36L3.66 25.36ZM12.46 14.14L9.46 17.14L0.66 8.34L3.66 5.34Z',
  ],
  pages: [
    'M31.25 27.25L5.5 27.25L5.5 0L31.25 0ZM10 9L10 22.75L15.25 22.75L15.25 9ZM19.25 17.75L19.25 22.75L26.75 22.75L26.75 17.75ZM19.25 9L19.25 13.75L26.75 13.75L26.75 9Z',
    'M3.75 27.75L0.75 30.75L0.75 4.75L3.75 1.75ZM13.5 21.04L11.71 21.04L11.71 13.79L13.5 12Z',
    'M26.5 32L2 32L5 29L29.5 29ZM22.21 21.04L20.96 21.04L20.96 19.5L23.75 19.5Z',
  ],
  jobs: [
    'M21.9 5.25L15.4 11.5L15.4 7.5L10 7.5L10 22.75L26.75 22.75L26.75 12.5L31.25 12.5L31.25 27.25L5.5 27.25L5.5 3L15.4 3L15.4 -1Z',
    'M3.75 27.75L0.75 30.75L0.75 7.75L3.75 4.75ZM25 21.04L22 21.04L22 17.25L25 14.25Z',
    'M26.5 32L2 32L5 29L29.5 29Z',
  ],
  sagas: [
    'M31.25 4.5L27.2 4.5L27.2 13.6L18.6 13.6L18.6 22.7L10 22.7L10 27.25L5.5 27.25L5.5 18.2L14.1 18.2L14.1 9.1L22.7 9.1L22.7 0L31.25 0Z',
    'M3.75 27.75L0.75 30.75L0.75 22.95L3.75 19.95ZM12.35 16.48L9.35 16.48L9.35 13.85L12.35 10.85ZM20.95 7.38L17.95 7.38L17.95 4.75L20.95 1.75Z',
    'M5.25 32L2 32L5 29L8.25 29ZM13.85 27.45L11.71 27.45L11.71 24.45L16.85 24.45ZM22.45 18.35L20.32 18.35L20.32 15.35L25.45 15.35Z',
  ],
  triggers: [
    'M20.75 10.5L29.5 10.5L13 27.25L8.6 27.25L14.4 15.6L7.25 15.6L7.25 13.25L20.5 0L26.75 0Z',
    'M5.5 16.57L2.5 19.57L2.5 18L5.5 15Z',
    'M8.25 32L5.1 32L8.1 29L11.25 29ZM8.4 20.35L3.75 20.35L6.75 17.35L11.4 17.35Z',
  ],
  streams: [
    'M24.75 27.3L5.5 27.3L5.5 22.8L24.75 22.8ZM31.25 19.7L12 19.7L12 15.2L31.25 15.2ZM24.75 12.1L5.5 12.1L5.5 7.6L24.75 7.6ZM31.25 4.5L12 4.5L12 0L31.25 0Z',
    'M3.75 27.8L0.75 30.8L0.75 27.55L3.75 24.55ZM10.25 20.2L9.37 21.09L7.25 21.09L7.25 19.95L10.25 16.95ZM3.75 12.6L0.75 15.6L0.75 12.35L3.75 9.35ZM10.25 5L9.37 5.88L7.25 5.88L7.25 4.75L10.25 1.75Z',
    'M20 32.05L2 32.05L5 29.05L23 29.05ZM26.46 24.48L26.46 21.45L29.5 21.45ZM10.29 16.3L9.73 16.85L2 16.85L5 13.85L10.29 13.85ZM26.46 9.29L26.46 6.25L29.5 6.25Z',
  ],
  agents: [
    'M10 5.82L18.4 14.21L26.75 5.82L26.75 0L31.25 0L31.25 7.68L20.65 18.33L20.65 27.25L16.15 27.25L16.15 18.33L5.5 7.68L5.5 0L10 0Z',
    'M14.4 27.75L11.4 30.75L11.4 24.33L14.4 21.33ZM13.52 19.2L10.52 22.2L1.63 13.32L4.63 10.32ZM3.75 8.18L0.75 11.18L0.75 4.75L3.75 1.75ZM25 5.15L22 8.16L22 4.75L25 1.75Z',
    'M15.9 32L12.65 32L15.65 29L18.9 29Z',
  ],
  mcp: [
    'M23.5 10.4L19 10.4L19 7L10 7L10 22.75L19 22.75L19 19.4L23.5 19.4L23.5 27.25L5.5 27.25L5.5 2.5L23.5 2.5ZM31.25 17.15L15.2 17.15L15.2 12.65L31.25 12.65Z',
    'M3.75 27.75L0.75 30.75L0.75 7.25L3.75 4.25ZM13.45 17.65L11.71 19.39L11.71 16.14L13.45 14.4Z',
    'M18.75 32L2 32L5 29L21.75 29ZM26.5 21.9L25.21 21.9L25.21 18.9L29.5 18.9ZM17.29 21.04L12.56 21.04L14.7 18.9L17.29 18.9ZM13.81 10.94L13.48 10.94L13.48 11.27L13 11.75L11.71 11.75L11.71 8.75L16 8.75Z',
  ],
  auth: [
    'M20 11.32L24.2 15.52L27.41 12.31L30.59 15.49L27.38 18.7L32.59 23.91L29.41 27.09L16.82 14.5L5.5 14.5L5.5 0L20 0ZM10 4.5L10 10L15.5 10L15.5 4.5Z',
    'M27.66 28.84L24.66 31.84L12.95 20.13L15.95 17.13ZM3.75 15L0.75 18L0.75 4.75L3.75 1.75Z',
    'M10.82 19.25L2 19.25L5 16.25L13.82 16.25Z',
  ],
  telemetry: [
    'M31.25 27.3L22 27.3L22 22.8L31.25 22.8ZM25 19.7L16.5 19.7L16.5 15.2L25 15.2ZM24 12.1L10 12.1L10 7.6L24 7.6ZM31.25 4.5L5.5 4.5L5.5 0L31.25 0Z',
    'M20.25 27.8L17.25 30.8L17.25 27.55L20.25 24.55ZM14.75 20.2L11.75 23.2L11.75 19.95L14.75 16.95ZM8.25 12.6L5.25 15.6L5.25 12.35L8.25 9.35ZM3.75 5L0.75 8L0.75 4.75L3.75 1.75Z',
    'M26.5 32.05L18.5 32.05L21.5 29.05L29.5 29.05ZM20.29 23.9L19.73 24.45L13 24.45L16 21.45L20.29 21.45ZM14.79 16.3L14.23 16.85L6.5 16.85L9.5 13.85L14.79 13.85ZM8.29 8.7L7.73 9.25L2 9.25L5 6.25L8.29 6.25ZM26.5 9.25L25.71 9.25L25.71 6.25L29.5 6.25Z',
  ],
  cli: [
    'M31.25 27.25L18.5 27.25L18.5 22.75L31.25 22.75ZM19.38 13.6L8.59 24.39L5.41 21.21L13.02 13.6L5.41 5.99L8.59 2.81Z',
    'M16.75 27.75L13.75 30.75L13.75 27.5L16.75 24.5Z',
    'M26.5 32L15 32L18 29L29.5 29ZM6.84 26.14L3.84 29.14L0.66 25.96L3.66 22.96ZM10.05 14.14L7.05 17.14L0.66 10.74L3.66 7.74Z',
  ],
  plugins: [
    'M13.4 15.75L23.4 15.75L23.4 9L31.25 9L31.25 27.25L5.5 27.25L5.5 9L13.4 9ZM20.7 13L16.1 13L16.1 0L20.7 0Z',
    'M3.75 27.75L0.75 30.75L0.75 13.75L3.75 10.75ZM14.35 7.29L11.35 7.29L11.35 4.75L14.35 1.75Z',
    'M26.5 32L2 32L5 29L29.5 29Z',
  ],
  data: [
    'M31.12 22.03L18.4 28.39L5.68 22.03L7.12 19.17L18.4 24.81L29.68 19.17ZM31.12 14.63L18.4 20.99L5.68 14.63L7.12 11.77L18.4 17.41L29.68 11.77ZM31.25 6.4L18.4 12.8L5.5 6.4L18.4 0Z',
    '',
    'M15.53 29.58L12.53 32.58L2.05 27.34L5.05 24.34ZM6.06 17.44L4.26 21.04L2.05 19.94L5.05 16.94ZM6.36 9.45L4.56 13.04L0.75 11.15L3.75 8.15Z',
  ],
  deploy: [
    'M10 22.75L26.75 22.75L26.75 15L31.25 15L31.25 27.25L5.5 27.25L5.5 15L10 15ZM28.59 9.41L25.41 12.59L20.65 7.83L20.65 19L16.15 19L16.15 7.83L11.39 12.59L8.21 9.41L18.4 -0.78Z',
    'M3.75 27.75L0.75 30.75L0.75 19.75L3.75 16.75ZM14.4 19.5L12.87 21.04L11.71 21.04L11.71 14.69L14.4 12.01ZM25 21.04L22.36 21.04L22.36 19.39L25 16.75Z',
    'M26.5 32L2 32L5 29L29.5 29ZM8.59 13.29L4.33 13.29L6.46 11.16Z',
  ],
  desktop: [
    'M25.25 27.25L11.5 27.25L11.5 22.75L25.25 22.75ZM31.25 20L5.5 20L5.5 0L31.25 0ZM10 4.5L10 15.5L26.75 15.5L26.75 4.5Z',
    'M9.75 27.75L6.75 30.75L6.75 27.5L9.75 24.5ZM3.75 20.5L0.75 23.5L0.75 4.75L3.75 1.75ZM25 13.79L22 13.79L22 10.5L25 7.5Z',
    'M20.5 32L8 32L11 29L23.5 29ZM9.79 23.85L8.88 24.75L2 24.75L5 21.75L9.79 21.75ZM26.96 24.29L26.96 21.75L29.5 21.75ZM20.75 9.25L11.71 9.25L11.71 6.25L23.75 6.25Z',
  ],
  notify: [
    'M31.25 19L18.14 19L11 27.25L11 19L5.5 19L5.5 0L31.25 0ZM10 4.5L10 14.5L26.75 14.5L26.75 4.5Z',
    'M9.25 29L6.25 32L6.25 25L9.25 22ZM3.75 19.5L0.75 22.5L0.75 4.75L3.75 1.75ZM25 12.79L22 12.79L22 10.5L25 7.5Z',
    'M5 23.75L2 23.75L5 20.75L8 20.75ZM26.5 23.75L16.3 23.75L18.89 20.75L29.5 20.75ZM20.75 9.25L11.71 9.25L11.71 6.25L23.75 6.25Z',
  ],
  fanin: [
    'M20.9 12.52L20.9 11.15L31.25 11.15L31.25 15.65L20.9 15.65L20.9 14.28L8.99 26.19L5.81 23.01L13.17 15.65L5.5 15.65L5.5 11.15L13.17 11.15L5.81 3.79L8.99 0.61Z',
    'M3.75 16.15L0.75 19.15L0.75 15.9L3.75 12.9ZM7.95 9.44L3.79 9.44L3.79 11.27L1.06 8.54L4.06 5.54Z',
    'M7.24 27.94L4.24 30.94L1.06 27.76L4.06 24.76ZM5.99 20.4L2 20.4L5 17.4L8.99 17.4ZM26.5 20.4L17.4 20.4L20.4 17.4L29.5 17.4Z',
  ],
  themes: [
    'M15.9 27.25L5.5 27.25L5.5 16.25L15.9 16.25ZM31.25 27.25L20.85 27.25L20.85 16.25L31.25 16.25ZM15.9 11L5.5 11L5.5 0L15.9 0ZM31.25 11L20.85 11L20.85 0L31.25 0Z',
    'M3.75 27.75L0.75 30.75L0.75 21L3.75 18ZM19.1 27.75L17.61 29.23L17.61 19.48L19.1 18ZM3.75 11.5L0.75 14.5L0.75 4.75L3.75 1.75ZM19.1 11.5L17.61 12.98L17.61 3.23L19.1 1.75Z',
    'M11.15 32L2 32L5 29L14.15 29ZM26.5 32L17.35 32L20.35 29L29.5 29ZM12.37 14.54L3.21 14.54L5 12.75L14.15 12.75ZM27.71 14.54L18.57 14.54L20.35 12.75L29.5 12.75Z',
  ],
  search: [
    'M31.25 19.5L12.68 19.5L6.79 25.39L3.61 22.21L9.4 16.42L9.4 0L31.25 0ZM13.9 4.5L13.9 15L26.75 15L26.75 4.5Z',
    'M7.65 15.74L4.65 18.74L4.65 4.75L7.65 1.75ZM25 13.29L22 13.29L22 10.5L25 7.5Z',
    'M5.04 27.14L2.04 30.14L-1.14 26.96L1.86 23.96ZM26.5 24.25L10.36 24.25L13.36 21.25L29.5 21.25ZM20.75 9.25L15.62 9.25L15.62 6.25L23.75 6.25Z',
  ],
  queue: [
    'M10.7 27.25L5.5 27.25L5.5 9.75L10.7 9.75ZM21 27.25L15.8 27.25L15.8 9.75L21 9.75ZM31.25 17.5L26.05 17.5L26.05 0L31.25 0Z',
    'M3.75 27.75L0.75 30.75L0.75 14.5L3.75 11.5ZM14.05 27.75L12.41 29.39L12.41 13.13L14.05 11.5ZM24.3 18L22.71 19.59L22.71 3.34L24.3 1.75Z',
    'M5.95 32L2 32L5 29L8.95 29ZM16.25 32L12.3 32L15.3 29L19.25 29ZM26.5 22.25L22.55 22.25L25.55 19.25L29.5 19.25Z',
  ],
} as const;

/** Name of an icon of the NetScript theme. */
export type NetscriptIconName = keyof typeof ICONS;

/** Name of a mark of the NetScript theme. `signal` is the logo of NetScript. */
export type NetscriptMarkName = keyof typeof MARKS;

declare module '@netscript/fresh-ui/primitives' {
  interface IconNameRegistry extends Record<NetscriptIconName | NetscriptMarkName, true> {}
}

/** Icons of the NetScript theme. */
export const NETSCRIPT_ICONS: IconSet = defineIconSet({
  id: 'netscript',
  viewBox: '0 0 24 24',
  strokeLinecap: 'butt',
  strokeLinejoin: 'miter',
  glyphs: {
    // A built-in name that the theme does not draw keeps its glyph with square joints.
    ...ICON_SETS.geometric.glyphs,
    ...ICONS,
    // Built-in names for an icon that the theme names by its meaning.
    'alert-triangle': ICONS.warning,
    'arrow-up-right': ICONS['arrow-out'],
    'circle-alert': ICONS.error,
    'circle-check': ICONS.done,
    'corner-down-left': ICONS.enter,
    'external-link': ICONS.external,
    'key-round': ICONS.key,
    'rotate-cw': ICONS.refresh,
  },
});

/** Marks of the NetScript theme. */
export const NETSCRIPT_MARKS: IconSet = defineIconSet({
  id: 'netscript-marks',
  viewBox: '0 0 32 32',
  glyphs: Object.fromEntries(
    Object.entries(MARKS).map(([name, paths]) => [name, mark(paths)]),
  ),
});

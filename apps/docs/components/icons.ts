/**
 * The icons of the documentation: a grid of 24, one stroke of 1.75 and round ends, as on the
 * landing page. The names are the built-in names of Fresh UI, so its components draw them too.
 */
import { defineIconSet, type IconSet } from '@netscript/fresh-ui/primitives';

declare module '@netscript/fresh-ui/primitives' {
  interface IconNameRegistry {
    'arrow-down': true;
    'arrow-up': true;
    contents: true;
    expand: true;
    moon: true;
    sun: true;
  }
}

export const DOCS_ICONS: IconSet = defineIconSet({
  id: 'netscript-docs',
  viewBox: '0 0 24 24',
  glyphs: {
    'arrow-down': ['M12 4.5V19M6.2 13.2L12 19L17.8 13.2'],
    'arrow-left': ['M19.5 12H5M10.8 6.2L5 12L10.8 17.8'],
    'arrow-right': ['M4.5 12H19M13.2 6.2L19 12L13.2 17.8'],
    'arrow-up': ['M12 19.5V5M6.2 10.8L12 5L17.8 10.8'],
    check: ['M5 12.8L9.8 17.5L19 7'],
    'chevron-down': ['M6 9.5L12 15.5L18 9.5'],
    'chevron-right': ['M9.5 6L15.5 12L9.5 18'],
    contents: ['M4 6.5H20M4 12H14.5M4 17.5H17.5'],
    copy: [
      'M11.75 8.75h5.5a3 3 0 0 1 3 3v5.5a3 3 0 0 1-3 3h-5.5a3 3 0 0 1-3-3v-5.5a3 3 0 0 1 3-3',
      'M15.25 5.9A2.4 2.4 0 0 0 12.85 3.75H6.15A2.4 2.4 0 0 0 3.75 6.15V12.85A2.4 2.4 0 0 0 5.9 15.25',
    ],
    'corner-down-left': ['M19.5 5.5V10.5A3 3 0 0 1 16.5 13.5H5M9.2 9.3L5 13.5L9.2 17.7'],
    expand: ['M14 4.8H19.2V10M19.2 4.8L13.6 10.4M10 19.2H4.8V14M4.8 19.2L10.4 13.6'],
    'file-text': [
      'M13.2 3.8H7.8A2.4 2.4 0 0 0 5.4 6.2V17.8A2.4 2.4 0 0 0 7.8 20.2H16.2A2.4 2.4 0 0 0 18.6 17.8V9.2ZM13.2 3.8V6.8A2.4 2.4 0 0 0 15.6 9.2H18.6',
    ],
    menu: ['M4 8.5H20M4 15.5H20'],
    moon: {
      paths: ['M20.3 14.6A8.6 8.6 0 1 1 9.4 3.7A6.9 6.9 0 0 0 20.3 14.6Z'],
      filled: true,
    },
    search: ['M10.8 4.2a6.6 6.6 0 1 0 0 13.2 6.6 6.6 0 0 0 0-13.2M15.7 15.7L20.3 20.3'],
    // The rays are lines and the body is solid, so the body is a stroke as wide as its radius.
    sun: [
      'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
      'M12 2.6V4.4M12 19.6V21.4M2.6 12H4.4M19.6 12H21.4M5.35 5.35L6.6 6.6M17.4 17.4L18.65 18.65M5.35 18.65L6.6 17.4M17.4 6.6L18.65 5.35',
    ],
    x: ['M6 6L18 18M18 6L6 18'],
  },
});

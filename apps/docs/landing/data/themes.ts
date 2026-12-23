/** The themes that the landing page shows. A phone starts with a rounder one. */
export const THEMES = [
  ['studio-utility', 'Utility'],
  ['studio-atelier', 'Atelier'],
  ['studio-cloud', 'Cloud'],
  ['studio-workshop', 'Workshop'],
  ['tonal', 'Tonal'],
  ['cupertino', 'Cupertino'],
  ['fluent', 'Fluent'],
  ['bloom', 'Bloom'],
  ['brutal', 'Brutal'],
  ['terminal', 'Terminal'],
] as const;

export type ThemeId = (typeof THEMES)[number][0];

export const FIRST_THEME: ThemeId = 'studio-atelier';
export const FIRST_THEME_ON_PHONE: ThemeId = 'tonal';

/**
 * @module
 * L0 platform-contract primitives for `@netscript/fresh-ui`.
 *
 * L0 intentionally stays small: prefer Preact intrinsic elements and platform
 * attributes, and use these helpers only where they encapsulate real behavior.
 */

import { createContext, h } from 'preact';
import type { ComponentChildren, CSSProperties, HTMLAttributes, SVGAttributes } from 'preact';
import { useContext } from 'preact/hooks';

/*!
 * arrow-down-right, arrow-left, arrow-right, arrow-up-right, bell, circle, circle-check, circle-dot, circle-alert, corner-down-left, file-text, folder, globe, grip-vertical, key-round, loader-circle, lock, lock-open, maximize-2, minimize-2, rotate-cw, shield-alert, shield-x, square, upload and wrench paths: Lucide / Feather.
 * https://github.com/lucide-icons/lucide/tree/main/icons
 *
 * ISC License
 * Copyright (c) 2026 Lucide Icons and Contributors
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * The MIT License (MIT), for these Feather-derived icons
 * Copyright (c) 2013-present Cole Bemis
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/**
 * Curated stroke-SVG paths supported by the package-owned icon primitive.
 */
export const ICON_PATHS = {
  'alert-triangle': ['M12 3 22 21H2Z', 'M12 9v4', 'M12 17h.01'],
  'arrow-down-right': ['m7 7 10 10', 'M17 7v10H7'],
  'arrow-left': ['m12 19-7-7 7-7', 'M19 12H5'],
  'arrow-right': ['M5 12h14', 'm12 5 7 7-7 7'],
  'arrow-up-right': ['M7 7h10v10', 'M7 17 17 7'],
  bell: [
    'M10.268 21a2 2 0 0 0 3.464 0',
    'M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326',
  ],
  calendar: ['M3 5h18v16H3Z', 'M8 3v4', 'M16 3v4', 'M3 11h18'],
  check: ['M20 6 9 17l-5-5'],
  'chevron-down': ['M6 9l6 6 6-6'],
  'chevron-left': ['M15 18l-6-6 6-6'],
  'chevron-right': ['M9 18l6-6-6-6'],
  'chevron-up': ['M18 15l-6-6-6 6'],
  circle: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z'],
  'circle-alert': ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 8v4', 'M12 16h.01'],
  'circle-check': ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'm16 9-5.5 5.5L8 12'],
  'circle-dot': [
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z',
    'M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
  ],
  'corner-down-left': ['M20 4v7a4 4 0 0 1-4 4H4', 'm9 10-5 5 5 5'],
  copy: [
    'M8 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2Z',
    'M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2',
  ],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'],
  'external-link': [
    'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
    'M15 3h6v6',
    'M10 14 21 3',
  ],
  'file-text': [
    'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z',
    'M14 2v5a1 1 0 0 0 1 1h5',
    'M10 9H8',
    'M16 13H8',
    'M16 17H8',
  ],
  folder: [
    'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
  ],
  globe: [
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z',
    'M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20',
    'M2 12h20',
  ],
  // Lucide's six radius-1 grip circles represented losslessly with closed arc paths.
  'grip-vertical': [
    'M10 12a1 1 0 1 0-2 0a1 1 0 1 0 2 0Z',
    'M10 5a1 1 0 1 0-2 0a1 1 0 1 0 2 0Z',
    'M10 19a1 1 0 1 0-2 0a1 1 0 1 0 2 0Z',
    'M16 12a1 1 0 1 0-2 0a1 1 0 1 0 2 0Z',
    'M16 5a1 1 0 1 0-2 0a1 1 0 1 0 2 0Z',
    'M16 19a1 1 0 1 0-2 0a1 1 0 1 0 2 0Z',
  ],
  info: ['M12 16v-4', 'M12 8h.01', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z'],
  'key-round': [
    'M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z',
    'M16.5 7.5a.5.5 0 1 1 0 1 .5.5 0 0 1 0-1',
  ],
  'loader-circle': ['M21 12a9 9 0 1 1-6.219-8.56'],
  lock: [
    'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z',
    'M7 11V7a5 5 0 0 1 10 0v4',
  ],
  'lock-open': [
    'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z',
    'M7 11V7a5 5 0 0 1 9.9-1',
  ],
  'maximize-2': ['M15 3h6v6', 'M21 3l-7 7', 'M3 21l7-7', 'M9 21H3v-6'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  'minimize-2': ['M4 14h6v6', 'M10 14l-7 7', 'M20 10h-6V4', 'M14 10l7-7'],
  minus: ['M5 12h14'],
  plus: ['M12 5v14', 'M5 12h14'],
  'rotate-cw': ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'],
  search: ['M21 21l-4.35-4.35', 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z'],
  settings: [
    'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
    'M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.88l-.06-.06A2 2 0 1 1 7.07 4.23l.06.06A1.7 1.7 0 0 0 9 4.63a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.88 1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z',
  ],
  'shield-alert': [
    'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
    'M12 8v4',
    'M12 16h.01',
  ],
  'shield-x': [
    'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
    'm14.5 9.5-5 5',
    'm9.5 9.5 5 5',
  ],
  square: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z'],
  trash: ['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6', 'M10 11v6', 'M14 11v6'],
  upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm17 8-5-5-5 5', 'M12 3v12'],
  wrench: [
    'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z',
  ],
  x: ['M18 6 6 18', 'M6 6l12 12'],
} as const;

/**
 * Icon names shipped by every built-in icon set.
 */
export type BuiltInIconName = keyof typeof ICON_PATHS;

/**
 * Registry of icon names accepted by {@link Icon}.
 *
 * Applications that ship their own glyphs widen {@link IconName} through
 * declaration merging, then provide the glyphs with {@link defineIconSet}:
 *
 * ```ts
 * declare module '@netscript/fresh-ui/primitives' {
 *   interface IconNameRegistry {
 *     'brand-mark': true;
 *   }
 * }
 * ```
 */
export interface IconNameRegistry extends Record<BuiltInIconName, true> {}

/**
 * Icon names supported by the package-owned stroke SVG primitive.
 *
 * Built-in names come from {@link ICON_PATHS}; applications add names by
 * augmenting {@link IconNameRegistry}.
 */
export type IconName = Extract<keyof IconNameRegistry, string>;

/**
 * SVG `stroke-linecap` values accepted by icon sets and glyph definitions.
 */
export type IconStrokeLinecap = 'butt' | 'round' | 'square';

/**
 * SVG `stroke-linejoin` values accepted by icon sets and glyph definitions.
 */
export type IconStrokeLinejoin = 'arcs' | 'bevel' | 'miter' | 'miter-clip' | 'round';

/**
 * SVG `fill-rule` values accepted by glyph definitions.
 */
export type IconFillRule = 'nonzero' | 'evenodd';

/**
 * One glyph with optional per-glyph geometry and paint overrides.
 */
export interface IconGlyphDefinition {
  /** SVG path data rendered as `glyph` parts, in paint order. */
  readonly paths: readonly string[];
  /** Glyph grid overriding the icon set's `viewBox`, for example `0 0 16 16`. */
  readonly viewBox?: string;
  /** Stroke cap overriding the icon set's cap. */
  readonly strokeLinecap?: IconStrokeLinecap;
  /** Stroke join overriding the icon set's join. */
  readonly strokeLinejoin?: IconStrokeLinejoin;
  /** Fill rule applied to the glyph paths. */
  readonly fillRule?: IconFillRule;
  /** Paints the paths with `currentColor` fill and no stroke, for solid glyphs. */
  readonly filled?: boolean;
  /**
   * CSS colors of the paths of a `filled` glyph, one entry for each path, for a glyph with several
   * surfaces. An `undefined` entry keeps `currentColor`. `Icon` does not cut such a glyph at the
   * edge of its grid, so a surface can reach over it.
   */
  readonly fills?: readonly (string | undefined)[];
}

/**
 * A glyph as plain stroke path data or as a full {@link IconGlyphDefinition}.
 */
export type IconGlyph = readonly string[] | IconGlyphDefinition;

/**
 * A named glyph table on one grid, rendered through {@link Icon}.
 *
 * Names a set does not define fall back to the default Lucide set, so a set
 * can carry only application glyphs or replace every built-in glyph.
 */
export interface IconSet<TName extends string = string> {
  /** Stable identifier, for example `lucide` or an application name. */
  readonly id: string;
  /** Default glyph grid as an SVG `viewBox`, for example `0 0 24 24`. */
  readonly viewBox: string;
  /** Glyphs keyed by icon name. */
  readonly glyphs: Readonly<Partial<Record<TName, IconGlyph>>>;
  /** Default stroke cap. Defaults to `round`. */
  readonly strokeLinecap?: IconStrokeLinecap;
  /** Default stroke join. Defaults to `round`. */
  readonly strokeLinejoin?: IconStrokeLinejoin;
}

/** SVG `<number>`: optional sign, digits with an optional fraction, optional exponent. */
const SVG_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * Validates an icon set definition and returns a frozen deep copy of it.
 *
 * Glyph tables and path lists are copied before they are frozen, so changing
 * the caller's arrays or objects after registration never alters the set.
 *
 * @param iconSet Icon set identifier, grid, glyph table and stroke defaults.
 * @returns A frozen deep copy of the definition.
 * @throws {TypeError} When the identifier is empty, a `viewBox` is not four
 * SVG numbers with a positive width and height, a glyph has no path data, or
 * `fills` is not one CSS color or `undefined` for each path.
 */
export function defineIconSet<const TName extends string>(
  iconSet: IconSet<TName>,
): IconSet<TName> {
  if (typeof iconSet.id !== 'string' || iconSet.id.trim() === '') {
    throw new TypeError('Icon set id must be a non-empty string.');
  }
  assertViewBox(iconSet.viewBox, `Icon set "${iconSet.id}"`);
  // Validate the copy, never the caller's object, so later mutation cannot bypass the checks.
  const set = freezeIconSet(iconSet);
  for (const [name, glyph] of Object.entries<IconGlyph | undefined>(set.glyphs)) {
    if (glyph === undefined) continue;
    const label = `Icon "${name}" in set "${iconSet.id}"`;
    const { paths, viewBox, fills } = toGlyphDefinition(glyph);
    if (
      paths.length === 0 || paths.some((path) => typeof path !== 'string' || path.trim() === '')
    ) {
      throw new TypeError(`${label} must define at least one non-empty path.`);
    }
    if (viewBox !== undefined) assertViewBox(viewBox, label);
    if (fills !== undefined && (fills.length !== paths.length || !fills.every(isFill))) {
      throw new TypeError(`${label} must define one CSS color or undefined for each path.`);
    }
  }
  return set;
}

/**
 * Frozen deep copy of an icon set, without validation. The static built-in sets use it directly
 * (the test suite runs them through {@link defineIconSet}), so bundles that only render icons do
 * not ship the validator.
 */
function freezeIconSet<TName extends string>(iconSet: IconSet<TName>): IconSet<TName> {
  const glyphs: Record<string, IconGlyph> = {};
  for (const [name, glyph] of Object.entries<IconGlyph | undefined>(iconSet.glyphs)) {
    if (glyph !== undefined) glyphs[name] = copyGlyph(glyph);
  }
  return Object.freeze({ ...iconSet, glyphs: Object.freeze(glyphs) as IconSet<TName>['glyphs'] });
}

/** A missing color, or a color that loads no file. */
function isFill(fill: unknown): boolean {
  return fill === undefined ||
    (typeof fill === 'string' && fill.trim() !== '' && !/url\s*\(/i.test(fill));
}

function copyGlyph(glyph: IconGlyph): IconGlyph {
  if (isGlyphPathList(glyph)) return Object.freeze([...glyph]);
  if (typeof glyph !== 'object' || glyph === null || !Array.isArray(glyph.paths)) {
    return Object.freeze({ paths: Object.freeze([]) });
  }
  return Object.freeze({
    ...glyph,
    paths: Object.freeze([...glyph.paths]),
    ...(glyph.fills === undefined ? undefined : {
      fills: Object.freeze(Array.isArray(glyph.fills) ? [...glyph.fills] : []),
    }),
  });
}

/**
 * Closed square dot centred on `x`, `y` for butt-capped sets: a zero-length
 * `h.01` dot paints nothing without a round or square cap.
 */
function squareDot(x: number, y: number): string {
  return `M${x - 0.25} ${y - 0.25}h.5v.5h-.5Z`;
}

const LUCIDE_ICON_SET = freezeIconSet<BuiltInIconName>({
  id: 'lucide',
  viewBox: '0 0 24 24',
  glyphs: ICON_PATHS,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
});

/**
 * Curated built-in icon sets, keyed by identifier.
 *
 * Every set defines every {@link BuiltInIconName} on a 24-unit grid. `lucide`
 * is the default; `sharp` keeps Lucide geometry with square caps and mitred
 * joins; `geometric` rebuilds organic glyphs from straight segments and arcs;
 * `minimal` drops containers and secondary strokes.
 */
export const ICON_SETS: {
  /** Lucide stroke glyphs with round caps and joins (default). */
  readonly lucide: IconSet<BuiltInIconName>;
  /** Containerless glyphs with fewer strokes and round caps. */
  readonly minimal: IconSet<BuiltInIconName>;
  /** Straight-segment glyphs with butt caps and mitred joins. */
  readonly geometric: IconSet<BuiltInIconName>;
  /** Lucide geometry with square caps and mitred joins. */
  readonly sharp: IconSet<BuiltInIconName>;
} = Object.freeze({
  lucide: LUCIDE_ICON_SET,
  minimal: freezeIconSet<BuiltInIconName>({
    id: 'minimal',
    viewBox: '0 0 24 24',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    glyphs: {
      ...ICON_PATHS,
      bell: ['M5 17h14', 'M7 17v-7a5 5 0 0 1 10 0v7'],
      'circle-alert': ['M12 7v6', 'M12 17h.01'],
      'circle-check': ['m19 7-9.5 9.5L5 12'],
      copy: ['M9 9h11v11H9Z', 'M5 15V4h11'],
      download: ['M12 3v12', 'm7 10 5 5 5-5', 'M5 21h14'],
      'file-text': ['M14 2H6v20h12V6Z', 'M9 12h6', 'M9 16h4'],
      globe: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M2 12h20'],
      info: ['M12 11v6', 'M12 7h.01'],
      'key-round': ['M8.5 20a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M11.5 13.5 20 5', 'm17 8 2 2'],
      lock: ['M6 11h12v10H6Z', 'M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11'],
      'lock-open': ['M6 11h12v10H6Z', 'M8.5 11V7.5a3.5 3.5 0 0 1 6.8-1.2'],
      menu: ['M4 8h16', 'M4 16h16'],
      settings: ['M4 8h16', 'M4 16h16', 'M9 6v4', 'M15 14v4'],
      square: ['M5 5h14v14H5Z'],
      trash: ['M4 6h16', 'm7 6 1 14h8l1-14', 'M10 6V4h4v2'],
      upload: ['M12 15V3', 'm7 8 5-5 5 5', 'M5 21h14'],
    },
  }),
  geometric: freezeIconSet<BuiltInIconName>({
    id: 'geometric',
    viewBox: '0 0 24 24',
    strokeLinecap: 'butt',
    strokeLinejoin: 'miter',
    glyphs: {
      ...ICON_PATHS,
      'alert-triangle': ['M12 3 22 21H2Z', 'M12 9v4', squareDot(12, 17)],
      bell: ['M6 17v-7a6 6 0 0 1 12 0v7', 'M4 17h16', 'M10 21h4'],
      'circle-alert': ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 8v4', squareDot(12, 16)],
      copy: ['M8 8h12v12H8Z', 'M16 8V4H4v12h4'],
      'corner-down-left': ['M20 4v11H4', 'm9 10-5 5 5 5'],
      download: ['M3 15v6h18v-6', 'm7 10 5 5 5-5', 'M12 15V3'],
      'external-link': ['M18 13v8H3V6h8', 'M15 3h6v6', 'M10 14 21 3'],
      'file-text': ['M4 2h10l6 6v14H4Z', 'M14 2v6h6', 'M8 9h2', 'M8 13h8', 'M8 17h8'],
      info: ['M12 16v-4', squareDot(12, 8), 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z'],
      'key-round': [
        'M7.5 21a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z',
        'M10.7 13.3 21 3',
        'm18 6 2.5 2.5',
        'm15 9 2 2',
      ],
      lock: ['M4 11h16v11H4Z', 'M8 11V7a4 4 0 0 1 8 0v4'],
      'lock-open': ['M4 11h16v11H4Z', 'M8 11V7a4 4 0 0 1 7.75-1.4'],
      settings: [
        'M12 2.5 20.2 7.25v9.5L12 21.5l-8.2-4.75v-9.5Z',
        'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
      ],
      'shield-alert': [
        'M12 2 20 5v6.5c0 4.8-3.3 8.4-8 10.5-4.7-2.1-8-5.7-8-10.5V5Z',
        'M12 8v4',
        squareDot(12, 16),
      ],
      'shield-x': [
        'M12 2 20 5v6.5c0 4.8-3.3 8.4-8 10.5-4.7-2.1-8-5.7-8-10.5V5Z',
        'm14.5 9.5-5 5',
        'm9.5 9.5 5 5',
      ],
      square: ['M4 4h16v16H4Z'],
      upload: ['M3 15v6h18v-6', 'm7 8 5-5 5 5', 'M12 3v12'],
    },
  }),
  sharp: freezeIconSet<BuiltInIconName>({
    id: 'sharp',
    viewBox: '0 0 24 24',
    glyphs: ICON_PATHS,
    strokeLinecap: 'square',
    strokeLinejoin: 'miter',
  }),
});

/**
 * Identifiers of the curated built-in icon sets in {@link ICON_SETS}.
 */
export type BuiltInIconSetId = keyof typeof ICON_SETS;

/**
 * CSS-compatible icon width and height value.
 */
export type IconSize = number | string;

/**
 * Public SVG attribute value accepted by the icon primitive.
 */
export type IconSvgAttributeValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly string[]
  | ((event: Event) => void);

/**
 * Fresh UI-owned SVG attributes accepted by the icon primitive.
 */
export type IconSvgAttributes = {
  /**
   * CSS class name forwarded to the rendered SVG.
   */
  class?: string;
  /**
   * JSX-compatible CSS class name forwarded to the rendered SVG.
   */
  className?: string;
  /**
   * Element identifier forwarded to the rendered SVG.
   */
  id?: string;
  /**
   * ARIA or semantic role forwarded to the rendered SVG.
   */
  role?: string;
  /**
   * Inline style forwarded to the rendered SVG.
   */
  style?: VisuallyHiddenStyle;
  /**
   * Keyboard tab order forwarded to the rendered SVG.
   */
  tabIndex?: number;
  /**
   * Decorative-state override. Defaults to `true` when no accessible name is present.
   */
  'aria-hidden'?: boolean | 'true' | 'false';
  /**
   * Accessible label forwarded to the rendered SVG.
   */
  'aria-label'?: string;
  /**
   * Accessible label reference forwarded to the rendered SVG.
   */
  'aria-labelledby'?: string;
  /**
   * Data attributes forwarded to the rendered SVG.
   */
  [attribute: `data-${string}`]: IconSvgAttributeValue;
  /**
   * ARIA attributes forwarded to the rendered SVG.
   */
  [attribute: `aria-${string}`]: IconSvgAttributeValue;
  /**
   * Event handlers forwarded to the rendered SVG.
   */
  [attribute: `on${string}`]: IconSvgAttributeValue;
};

/**
 * Props accepted by {@link Icon}.
 */
export type IconProps =
  & Omit<IconSvgAttributes, 'fill' | 'stroke'>
  & {
    /**
     * SVG fill is package-token driven and cannot be caller-overridden.
     */
    fill?: never;
    /**
     * Icon set for this icon, overriding the nearest {@link IconProvider}.
     */
    iconSet?: IconSet;
    /**
     * Name of the icon path set to render.
     */
    name: IconName;
    /**
     * SVG width and height. Defaults to `1em`.
     */
    size?: IconSize;
    /**
     * Optional accessible title. Omit for decorative icons.
     */
    title?: string;
    /**
     * SVG stroke is package-token driven and cannot be caller-overridden.
     */
    stroke?: never;
  };

/**
 * Primitive value that can be rendered by an L0 helper.
 */
export type PrimitiveChild =
  | PrimitiveNode
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined;

/**
 * Renderable content accepted by L0 primitives.
 */
export type PrimitiveChildren = PrimitiveChild | readonly PrimitiveChild[];

/**
 * Structural node returned by element-producing L0 primitives.
 *
 * The deliberately minimal shape is satisfied by Preact VNodes without
 * exposing Preact's generic props parameter through the package surface.
 */
export interface PrimitiveNode {
  /** Render target, such as an intrinsic element name or component function. */
  readonly type: unknown;
  /** Props attached to the rendered node. */
  readonly props: unknown;
  /** Optional render key carried by the rendered node. */
  readonly key: unknown;
}

/**
 * Inline style accepted by visually-hidden primitives.
 */
export type VisuallyHiddenStyle =
  | string
  | Record<string, string | number | null | undefined>;

const visuallyHiddenStyle: CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: '-1px',
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

const visuallyHiddenCssText =
  'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0, 0, 0, 0);white-space:nowrap;border:0';

const IconSetContext = createContext<IconSet>(LUCIDE_ICON_SET);

/**
 * Props accepted by {@link IconProvider}.
 */
export interface IconProviderProps {
  /**
   * Icon set used by every descendant {@link Icon} without its own `iconSet`.
   */
  iconSet: IconSet;
  /**
   * Subtree that renders icons from the provided set.
   */
  children?: PrimitiveChildren;
}

/**
 * Provides an icon set to every descendant {@link Icon}.
 *
 * Nested providers override outer ones; an `iconSet` prop on an icon overrides
 * both. Without a provider, icons render the default Lucide set.
 */
export function IconProvider({ iconSet, children }: IconProviderProps): PrimitiveNode {
  return h(IconSetContext.Provider, { value: iconSet }, children as ComponentChildren);
}

/**
 * Returns the icon set provided by the nearest {@link IconProvider}.
 *
 * Call it during a component render, like any Preact hook.
 *
 * @returns The provided icon set, or the default Lucide set without a provider.
 */
export function useIconSet(): IconSet {
  return useContext(IconSetContext);
}

/**
 * Renders a token-driven stroke SVG icon.
 *
 * Glyphs come from the `iconSet` prop, else the nearest {@link IconProvider},
 * else the default Lucide set; a name missing from a custom set falls back to
 * Lucide. Glyph paths use `vector-effect="non-scaling-stroke"`, so
 * `--ns-icon-stroke-width` is drawn in CSS pixels at every rendered size.
 *
 * @param props Icon name, size, optional title and icon set, and SVG attributes.
 * @param context Provided icon set. Preact passes it while rendering; direct
 * calls may omit it.
 * @returns The rendered SVG node.
 */
export function Icon(props: IconProps, context?: unknown): PrimitiveNode {
  const rawProps = props as IconProps & { fill?: unknown; stroke?: unknown };
  const {
    name,
    size = '1em',
    title,
    iconSet,
    fill: _fill,
    stroke: _stroke,
    role,
    'aria-hidden': ariaHidden,
    ...svgProps
  } = rawProps;
  const hasAccessibleName = title !== undefined || svgProps['aria-label'] !== undefined ||
    svgProps['aria-labelledby'] !== undefined;
  const resolved = resolveIconGlyph(
    name,
    iconSet ?? (isIconSet(context) ? context : LUCIDE_ICON_SET),
  );
  const glyph = resolved?.glyph;

  return h(
    'svg',
    {
      ...(svgProps as SVGAttributes<SVGSVGElement>),
      'aria-hidden': ariaHidden ?? (hasAccessibleName ? undefined : true),
      'data-part': 'root',
      'data-scope': 'icon',
      fill: 'none',
      height: size,
      ...(glyph?.fills && { overflow: 'visible' }),
      role: role ?? (hasAccessibleName ? 'img' : undefined),
      stroke: 'currentColor',
      'stroke-linecap': glyph?.strokeLinecap ?? resolved?.set.strokeLinecap ?? 'round',
      'stroke-linejoin': glyph?.strokeLinejoin ?? resolved?.set.strokeLinejoin ?? 'round',
      'stroke-width': 'var(--ns-icon-stroke-width, 2)',
      viewBox: glyph?.viewBox ?? resolved?.set.viewBox ?? LUCIDE_ICON_SET.viewBox,
      width: size,
      xmlns: 'http://www.w3.org/2000/svg',
    },
    title === undefined ? null : h('title', null, title),
    ...(glyph?.paths ?? []).map((d, index) =>
      h('path', {
        d,
        key: d,
        'data-part': 'glyph',
        'data-scope': 'icon',
        'vector-effect': 'non-scaling-stroke',
        ...(glyph?.fillRule === undefined ? undefined : { 'fill-rule': glyph.fillRule }),
        ...(glyph?.filled
          ? { fill: glyph.fills?.[index] ?? 'currentColor', stroke: 'none' }
          : undefined),
      })
    ),
  );
}

// Preact passes a function component's `contextType` value as its second render argument, which
// keeps `Icon` hook-free so direct `Icon(props)` calls outside a render keep working.
Object.defineProperty(Icon, 'contextType', { value: IconSetContext });

interface ResolvedIconGlyph {
  readonly set: IconSet;
  readonly glyph: IconGlyphDefinition;
}

function resolveIconGlyph(name: string, iconSet: IconSet): ResolvedIconGlyph | undefined {
  for (const set of iconSet === LUCIDE_ICON_SET ? [iconSet] : [iconSet, LUCIDE_ICON_SET]) {
    const glyph = Object.hasOwn(set.glyphs, name)
      ? (set.glyphs as Readonly<Record<string, IconGlyph | undefined>>)[name]
      : undefined;
    if (glyph !== undefined) return { set, glyph: toGlyphDefinition(glyph) };
  }
  return undefined;
}

function toGlyphDefinition(glyph: IconGlyph): IconGlyphDefinition {
  return isGlyphPathList(glyph) ? { paths: glyph } : glyph;
}

function isGlyphPathList(glyph: IconGlyph): glyph is readonly string[] {
  return Array.isArray(glyph);
}

function isIconSet(value: unknown): value is IconSet {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<IconSet>;
  return typeof candidate.id === 'string' && typeof candidate.viewBox === 'string' &&
    typeof candidate.glyphs === 'object' && candidate.glyphs !== null;
}

function assertViewBox(viewBox: unknown, label: string): void {
  // `Number()` alone accepts `0x10`, `0b1`, `Infinity` and empty strings; only the SVG number
  // grammar, separated by whitespace and/or one comma, is a valid viewBox. `1e999` still fails
  // the finiteness check below.
  const tokens = typeof viewBox === 'string' ? viewBox.trim().split(/\s*,\s*|\s+/) : [];
  const parts = tokens.every((token) => SVG_NUMBER.test(token)) ? tokens.map(Number) : [];
  if (
    parts.length !== 4 || parts.some((part) => !Number.isFinite(part)) || parts[2] <= 0 ||
    parts[3] <= 0
  ) {
    throw new TypeError(
      `${label} viewBox must be four numbers with a positive width and height.`,
    );
  }
}

/**
 * Props accepted by {@link VisuallyHidden} and {@link SrOnly}.
 */
export interface VisuallyHiddenProps {
  /**
   * Content rendered inside the visually-hidden span.
   */
  children?: PrimitiveChildren;
  /**
   * Inline style overrides merged after the platform visually-hidden rule.
   */
  style?: VisuallyHiddenStyle;
  /**
   * Additional native attributes forwarded to the rendered span.
   */
  [attribute: string]: unknown;
}

/**
 * Renders content for assistive technology while keeping it visually hidden.
 */
export function VisuallyHidden(
  { children, style, ...props }: VisuallyHiddenProps,
): PrimitiveNode {
  const spanProps = props as HTMLAttributes<HTMLSpanElement>;

  return (
    <span {...spanProps} style={mergeVisuallyHiddenStyle(style)}>
      {children as ComponentChildren}
    </span>
  ) as PrimitiveNode;
}

/**
 * Alias for {@link VisuallyHidden} using the common screen-reader naming.
 */
export function SrOnly(props: VisuallyHiddenProps): PrimitiveNode {
  return VisuallyHidden(props);
}

/**
 * Props accepted by {@link Show}.
 */
export interface ShowProps<T> {
  /**
   * Truthy values render `children`; false, null, and undefined render `fallback`.
   */
  when: T | false | null | undefined;
  /**
   * Content rendered when `when` is false, null, or undefined.
   */
  fallback?: PrimitiveChildren;
  /**
   * Rendered directly or called with the narrowed truthy value.
   */
  children: PrimitiveChildren | ((value: NonNullable<T>) => PrimitiveChildren);
}

/**
 * Conditionally renders children without introducing an extra DOM wrapper.
 */
export function Show<T>(
  { when, fallback = null, children }: ShowProps<T>,
): PrimitiveChildren {
  if (!when) {
    return fallback;
  }

  if (typeof children === 'function') {
    return children(when as NonNullable<T>);
  }

  return children;
}

function mergeVisuallyHiddenStyle(
  style: VisuallyHiddenStyle | undefined,
): VisuallyHiddenStyle {
  if (typeof style === 'string') {
    return style.length > 0 ? `${visuallyHiddenCssText};${style}` : visuallyHiddenCssText;
  }

  return {
    ...visuallyHiddenStyle,
    ...(style ?? {}),
  };
}

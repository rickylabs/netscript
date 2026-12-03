/**
 * @module
 * L0 platform-contract primitives for `@netscript/fresh-ui`.
 *
 * L0 intentionally stays small: prefer Preact intrinsic elements and platform
 * attributes, and use these helpers only where they encapsulate real behavior.
 */

import { h } from 'preact';
import type { ComponentChildren, JSX } from 'preact';

/*!
 * arrow-left, arrow-right, bell, circle, circle-check, circle-alert, corner-down-left, file-text, globe, key-round, loader-circle, lock, lock-open, maximize-2, minimize-2, shield-alert, shield-x and wrench paths: Lucide / Feather.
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
  'arrow-left': ['m12 19-7-7 7-7', 'M19 12H5'],
  'arrow-right': ['M5 12h14', 'm12 5 7 7-7 7'],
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
  globe: [
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z',
    'M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20',
    'M2 12h20',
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
  trash: ['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6', 'M10 11v6', 'M14 11v6'],
  wrench: [
    'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z',
  ],
  x: ['M18 6 6 18', 'M6 6l12 12'],
} as const;

/**
 * Icon names supported by the package-owned stroke SVG primitive.
 */
export type IconName = keyof typeof ICON_PATHS;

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

const visuallyHiddenStyle: JSX.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

const visuallyHiddenCssText =
  'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0, 0, 0, 0);white-space:nowrap;border:0';

/**
 * Renders a token-driven stroke SVG icon.
 */
export function Icon(props: IconProps): PrimitiveNode {
  const rawProps = props as IconProps & { fill?: unknown; stroke?: unknown };
  const {
    name,
    size = '1em',
    title,
    fill: _fill,
    stroke: _stroke,
    role,
    'aria-hidden': ariaHidden,
    ...svgProps
  } = rawProps;
  const hasAccessibleName = title !== undefined || svgProps['aria-label'] !== undefined ||
    svgProps['aria-labelledby'] !== undefined;

  return h(
    'svg',
    {
      ...(svgProps as JSX.SVGAttributes<SVGSVGElement>),
      'aria-hidden': ariaHidden ?? (hasAccessibleName ? undefined : true),
      'data-part': 'root',
      'data-scope': 'icon',
      fill: 'none',
      height: size,
      role: role ?? (hasAccessibleName ? 'img' : undefined),
      stroke: 'currentColor',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'stroke-width': 'var(--ns-icon-stroke-width, 2)',
      viewBox: '0 0 24 24',
      width: size,
      xmlns: 'http://www.w3.org/2000/svg',
    },
    title === undefined ? null : h('title', null, title),
    ...ICON_PATHS[name].map((d) =>
      h('path', { d, key: d, 'data-part': 'glyph', 'data-scope': 'icon' })
    ),
  );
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
  const spanProps = props as JSX.HTMLAttributes<HTMLSpanElement>;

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

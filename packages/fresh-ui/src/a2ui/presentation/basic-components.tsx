/**
 * Preact component bindings for all 18 official **A2UI Basic Catalog v1.0** components
 * (`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`).
 *
 * Uses Web-Platform-native primitives (`<dialog>` for `Modal`, APG `role="tablist"` for `Tabs`,
 * native form controls with two-way `@path` binding and `@checks` validation, and
 * `OriginCheckedLinkPolicy`-sanitized media URLs).
 *
 * @module
 */

import { h, type JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { A2UI_BASIC_CATALOG_ID } from '@netscript/ai/a2ui';
import { Icon, ICON_PATHS, type IconName } from '../../../primitives.tsx';
import type {
  A2uiComponentRegistryEntry,
  A2uiComponentRenderer,
  A2uiRenderContext,
} from '../domain/registry-types.ts';
import { BASIC_INPUT_COMPONENT_ENTRIES } from './basic-input-components.tsx';
import {
  extractAccessibilityProps,
  readTextValue,
  sanitizeMediaUrl,
  weightStyle,
} from './render-helpers.ts';

const JUSTIFY_MAP: Readonly<Record<string, string>> = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  spaceBetween: 'space-between',
  spaceAround: 'space-around',
  spaceEvenly: 'space-evenly',
  stretch: 'stretch',
};
const ALIGN_MAP: Readonly<Record<string, string>> = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  stretch: 'stretch',
};
const mapJustify = (v: unknown): string | undefined =>
  typeof v === 'string' ? JUSTIFY_MAP[v] : undefined;
const mapAlign = (v: unknown): string | undefined =>
  typeof v === 'string' ? ALIGN_MAP[v] : undefined;

const renderText: A2uiComponentRenderer = (props, ctx) => {
  const variant = props.variant === 'caption' ? 'caption' : 'body';
  return h(
    variant === 'caption' ? 'span' : 'p',
    {
      class: 'ns-a2ui-text',
      'data-a2ui-component': 'Text',
      'data-variant': variant,
      style: weightStyle(props.weight),
      ...extractAccessibilityProps(ctx),
    },
    readTextValue(ctx.readDynamicValue(props.text)),
  );
};

const renderImage: A2uiComponentRenderer = (props, ctx) => {
  const safeUrl = sanitizeMediaUrl(ctx.readDynamicValue(props.url), ctx.linkPolicy);
  const alt = readTextValue(ctx.readDynamicValue(props.description));
  const aria = extractAccessibilityProps(ctx);
  if (!safeUrl) {
    return h(
      'div',
      {
        role: 'img',
        class: 'ns-a2ui-image',
        'data-a2ui-component': 'Image',
        'data-a2ui-blocked-url': 'true',
        'aria-label': alt || aria['aria-label'] || 'Blocked image',
        style: weightStyle(props.weight),
      },
      alt || 'Blocked image URL',
    );
  }
  const fit = typeof props.fit === 'string' ? props.fit : undefined;
  return h('img', {
    src: safeUrl,
    alt,
    class: 'ns-a2ui-image',
    'data-a2ui-component': 'Image',
    'data-variant': typeof props.variant === 'string' ? props.variant : undefined,
    'data-fit': fit,
    loading: 'lazy',
    referrerpolicy: 'no-referrer',
    style: {
      ...(weightStyle(props.weight) ?? {}),
      ...(fit ? { objectFit: fit === 'scaleDown' ? 'scale-down' : fit } : {}),
    },
    ...aria,
  });
};

const renderIcon: A2uiComponentRenderer = (props, ctx) => {
  const rawName = ctx.readDynamicValue(props.name);
  const iconName = typeof rawName === 'string'
    ? rawName
    : typeof rawName === 'object' && rawName !== null && 'name' in rawName
    ? readTextValue((rawName as Record<string, unknown>).name)
    : '';
  const aria = extractAccessibilityProps(ctx);
  const known = Object.hasOwn(ICON_PATHS, iconName);
  return h(
    'span',
    {
      class: 'ns-a2ui-icon',
      'data-a2ui-component': 'Icon',
      'data-icon-name': known ? iconName : (iconName || 'unknown'),
      style: weightStyle(props.weight),
      ...aria,
    },
    known ? h(Icon, { name: iconName as IconName, title: aria['aria-label'] }) : iconName,
  );
};

const renderVideo: A2uiComponentRenderer = (props, ctx) => {
  const safeUrl = sanitizeMediaUrl(ctx.readDynamicValue(props.url), ctx.linkPolicy);
  const aria = extractAccessibilityProps(ctx);
  if (!safeUrl) {
    return h(
      'div',
      {
        class: 'ns-a2ui-video',
        'data-a2ui-component': 'Video',
        'data-a2ui-blocked-url': 'true',
        ...aria,
      },
      'Blocked video URL',
    );
  }
  return h('video', {
    src: safeUrl,
    poster: sanitizeMediaUrl(ctx.readDynamicValue(props.posterUrl), ctx.linkPolicy),
    controls: true,
    preload: 'metadata',
    class: 'ns-a2ui-video',
    'data-a2ui-component': 'Video',
    style: weightStyle(props.weight),
    ...aria,
  });
};

const renderAudioPlayer: A2uiComponentRenderer = (props, ctx) => {
  const safeUrl = sanitizeMediaUrl(ctx.readDynamicValue(props.url), ctx.linkPolicy);
  const description = readTextValue(ctx.readDynamicValue(props.description));
  const aria = extractAccessibilityProps(ctx);
  if (!safeUrl) {
    return h(
      'div',
      {
        class: 'ns-a2ui-audio',
        'data-a2ui-component': 'AudioPlayer',
        'data-a2ui-blocked-url': 'true',
        ...aria,
      },
      description || 'Blocked audio URL',
    );
  }
  return h(
    'figure',
    {
      class: 'ns-a2ui-audio',
      'data-a2ui-component': 'AudioPlayer',
      style: weightStyle(props.weight),
      ...aria,
    },
    description ? h('figcaption', { class: 'ns-a2ui-audio__caption' }, description) : null,
    h('audio', { src: safeUrl, controls: true, preload: 'metadata' }),
  );
};

function renderFlex(
  props: Readonly<Record<string, unknown>>,
  ctx: A2uiRenderContext,
  component: 'Row' | 'Column' | 'List',
  className: string,
  dir: 'row' | 'column',
  extra?: Record<string, unknown>,
): JSX.Element {
  const j = component === 'List' ? undefined : mapJustify(props.justify);
  const a = mapAlign(props.align);
  return h(
    'div',
    {
      class: className,
      'data-a2ui-component': component,
      ...extra,
      style: {
        display: 'flex',
        flexDirection: dir,
        ...(j ? { justifyContent: j } : {}),
        ...(a ? { alignItems: a } : {}),
        ...(weightStyle(props.weight) ?? {}),
      },
      ...extractAccessibilityProps(ctx),
    },
    ctx.renderChildList(props.children),
  );
}

const renderRow: A2uiComponentRenderer = (p, ctx) =>
  renderFlex(p, ctx, 'Row', 'ns-a2ui-row', 'row');
const renderColumn: A2uiComponentRenderer = (p, ctx) =>
  renderFlex(p, ctx, 'Column', 'ns-stack ns-a2ui-column', 'column');
const renderList: A2uiComponentRenderer = (p, ctx) => {
  const d = p.direction === 'horizontal' ? 'horizontal' : 'vertical';
  return renderFlex(p, ctx, 'List', 'ns-a2ui-list', d === 'horizontal' ? 'row' : 'column', {
    role: 'list',
    'data-direction': d,
  });
};

const renderCard: A2uiComponentRenderer = (props, ctx) =>
  h(
    'article',
    {
      class: 'ns-card ns-a2ui-card',
      'data-scope': 'card',
      'data-part': 'root',
      'data-variant': 'default',
      'data-a2ui-component': 'Card',
      style: weightStyle(props.weight),
      ...extractAccessibilityProps(ctx),
    },
    h(
      'div',
      { class: 'ns-card__body', 'data-scope': 'card', 'data-part': 'body' },
      ctx.renderChild(props.child),
    ),
  );

function BasicTabsView(
  { tabs, weight, ctx }: {
    readonly tabs: readonly { readonly title?: unknown; readonly child?: unknown }[];
    readonly weight: unknown;
    readonly ctx: A2uiRenderContext;
  },
): JSX.Element {
  const [activeIndex, setActiveIndex] = useState(0);
  const safeIndex = tabs.length > 0 ? Math.min(activeIndex, tabs.length - 1) : 0;
  return h(
    'div',
    {
      class: 'ns-tabs ns-a2ui-tabs',
      'data-a2ui-component': 'Tabs',
      style: weightStyle(weight),
      ...extractAccessibilityProps(ctx),
    },
    h(
      'div',
      { role: 'tablist', class: 'ns-tabs__list' },
      tabs.map((tab, index) => {
        const selected = index === safeIndex;
        return h(
          'button',
          {
            key: index,
            type: 'button',
            role: 'tab',
            'aria-selected': selected ? 'true' : 'false',
            'data-state': selected ? 'active' : 'inactive',
            class: 'ns-tabs__trigger',
            onClick: () => setActiveIndex(index),
          },
          readTextValue(ctx.readDynamicValue(tab.title)) || `Tab ${index + 1}`,
        );
      }),
    ),
    tabs.length > 0
      ? h(
        'div',
        { role: 'tabpanel', class: 'ns-tabs__content' },
        ctx.renderChild(tabs[safeIndex]?.child),
      )
      : null,
  );
}

const renderTabs: A2uiComponentRenderer = (props, ctx) =>
  h(BasicTabsView, {
    tabs: Array.isArray(props.tabs)
      ? (props.tabs as readonly { readonly title?: unknown; readonly child?: unknown }[])
      : [],
    weight: props.weight,
    ctx,
  });

function BasicModalView(
  { triggerId, contentId, weight, ctx }: {
    readonly triggerId: unknown;
    readonly contentId: unknown;
    readonly weight: unknown;
    readonly ctx: A2uiRenderContext;
  },
): JSX.Element {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openModal = (): void => {
    setOpen(true);
    const el = dialogRef.current;
    if (el && typeof el.showModal === 'function' && !el.open) el.showModal();
  };
  const closeModal = (): void => {
    setOpen(false);
    const el = dialogRef.current;
    if (el && typeof el.close === 'function' && el.open) el.close();
  };
  return h(
    'div',
    {
      class: 'ns-a2ui-modal',
      'data-a2ui-component': 'Modal',
      'data-state': open ? 'open' : 'closed',
      style: weightStyle(weight),
      ...extractAccessibilityProps(ctx),
    },
    h('div', { class: 'ns-a2ui-modal__trigger', onClick: openModal }, ctx.renderChild(triggerId)),
    h(
      'dialog',
      {
        ref: dialogRef,
        class: 'ns-dialog ns-a2ui-modal__dialog',
        open: open || undefined,
        onClose: () => setOpen(false),
      },
      h('div', { class: 'ns-a2ui-modal__content' }, ctx.renderChild(contentId)),
      h(
        'button',
        {
          type: 'button',
          class: 'ns-btn ns-a2ui-modal__close',
          'data-scope': 'button',
          'data-part': 'root',
          'data-variant': 'outline',
          'data-size': 'sm',
          onClick: closeModal,
        },
        'Close',
      ),
    ),
  );
}

const renderModal: A2uiComponentRenderer = (props, ctx) =>
  h(BasicModalView, {
    triggerId: props.trigger,
    contentId: props.content,
    weight: props.weight,
    ctx,
  });

const renderDivider: A2uiComponentRenderer = (props, ctx) => {
  const orientation = Object.hasOwn(props, 'axis') && props['axis'] === 'vertical'
    ? 'vertical'
    : 'horizontal';
  return h('hr', {
    role: 'separator',
    'aria-orientation': orientation,
    class: 'ns-separator ns-a2ui-divider',
    'data-a2ui-component': 'Divider',
    'data-orientation': orientation,
    style: weightStyle(props.weight),
    ...extractAccessibilityProps(ctx),
  });
};

const BASIC_LAYOUT_RENDERERS: Readonly<Record<string, A2uiComponentRenderer>> = {
  Text: renderText,
  Image: renderImage,
  Icon: renderIcon,
  Video: renderVideo,
  AudioPlayer: renderAudioPlayer,
  Row: renderRow,
  Column: renderColumn,
  List: renderList,
  Card: renderCard,
  Tabs: renderTabs,
  Modal: renderModal,
  Divider: renderDivider,
};

/** Pre-built registry entries covering all 18 official A2UI Basic Catalog v1.0 components. */
export const BASIC_CATALOG_COMPONENT_ENTRIES: readonly A2uiComponentRegistryEntry[] = Object.freeze(
  [
    ...Object.entries(BASIC_LAYOUT_RENDERERS).map(([componentName, renderer]) => ({
      catalogId: A2UI_BASIC_CATALOG_ID,
      componentName,
      renderer,
    })),
    ...BASIC_INPUT_COMPONENT_ENTRIES,
  ],
);

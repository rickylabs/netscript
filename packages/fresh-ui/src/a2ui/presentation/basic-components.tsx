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

function mapJustify(value: unknown): string | undefined {
  switch (value) {
    case 'start':
      return 'flex-start';
    case 'center':
      return 'center';
    case 'end':
      return 'flex-end';
    case 'spaceBetween':
      return 'space-between';
    case 'spaceAround':
      return 'space-around';
    case 'spaceEvenly':
      return 'space-evenly';
    case 'stretch':
      return 'stretch';
    default:
      return undefined;
  }
}

function mapAlign(value: unknown): string | undefined {
  switch (value) {
    case 'start':
      return 'flex-start';
    case 'center':
      return 'center';
    case 'end':
      return 'flex-end';
    case 'stretch':
      return 'stretch';
    default:
      return undefined;
  }
}

const renderText: A2uiComponentRenderer = (props, ctx) => {
  const content = readTextValue(ctx.readDynamicValue(props.text));
  const variant = props.variant === 'caption' ? 'caption' : 'body';
  const aria = extractAccessibilityProps(ctx);
  const tag = variant === 'caption' ? 'span' : 'p';
  return h(
    tag,
    {
      class: 'ns-a2ui-text',
      'data-a2ui-component': 'Text',
      'data-variant': variant,
      style: weightStyle(props.weight),
      ...aria,
    },
    content,
  );
};

const renderImage: A2uiComponentRenderer = (props, ctx) => {
  const rawUrl = ctx.readDynamicValue(props.url);
  const safeUrl = sanitizeMediaUrl(rawUrl, ctx.linkPolicy);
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
  const variant = typeof props.variant === 'string' ? props.variant : undefined;
  return h('img', {
    src: safeUrl,
    alt,
    class: 'ns-a2ui-image',
    'data-a2ui-component': 'Image',
    'data-variant': variant,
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
  if (Object.hasOwn(ICON_PATHS, iconName)) {
    return h(
      'span',
      {
        class: 'ns-a2ui-icon',
        'data-a2ui-component': 'Icon',
        'data-icon-name': iconName,
        style: weightStyle(props.weight),
        ...aria,
      },
      h(Icon, { name: iconName as IconName, title: aria['aria-label'] }),
    );
  }
  return h(
    'span',
    {
      class: 'ns-a2ui-icon',
      'data-a2ui-component': 'Icon',
      'data-icon-name': iconName || 'unknown',
      style: weightStyle(props.weight),
      ...aria,
    },
    iconName,
  );
};

const renderVideo: A2uiComponentRenderer = (props, ctx) => {
  const safeUrl = sanitizeMediaUrl(ctx.readDynamicValue(props.url), ctx.linkPolicy);
  const safePoster = sanitizeMediaUrl(ctx.readDynamicValue(props.posterUrl), ctx.linkPolicy);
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
    poster: safePoster,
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

const renderRow: A2uiComponentRenderer = (props, ctx) => {
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      class: 'ns-a2ui-row',
      'data-a2ui-component': 'Row',
      style: {
        display: 'flex',
        flexDirection: 'row',
        ...(mapJustify(props.justify) ? { justifyContent: mapJustify(props.justify) } : {}),
        ...(mapAlign(props.align) ? { alignItems: mapAlign(props.align) } : {}),
        ...(weightStyle(props.weight) ?? {}),
      },
      ...aria,
    },
    ctx.renderChildList(props.children),
  );
};

const renderColumn: A2uiComponentRenderer = (props, ctx) => {
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      class: 'ns-stack ns-a2ui-column',
      'data-a2ui-component': 'Column',
      style: {
        display: 'flex',
        flexDirection: 'column',
        ...(mapJustify(props.justify) ? { justifyContent: mapJustify(props.justify) } : {}),
        ...(mapAlign(props.align) ? { alignItems: mapAlign(props.align) } : {}),
        ...(weightStyle(props.weight) ?? {}),
      },
      ...aria,
    },
    ctx.renderChildList(props.children),
  );
};

const renderList: A2uiComponentRenderer = (props, ctx) => {
  const direction = props.direction === 'horizontal' ? 'horizontal' : 'vertical';
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      role: 'list',
      class: 'ns-a2ui-list',
      'data-a2ui-component': 'List',
      'data-direction': direction,
      style: {
        display: 'flex',
        flexDirection: direction === 'horizontal' ? 'row' : 'column',
        ...(mapAlign(props.align) ? { alignItems: mapAlign(props.align) } : {}),
        ...(weightStyle(props.weight) ?? {}),
      },
      ...aria,
    },
    ctx.renderChildList(props.children),
  );
};

const renderCard: A2uiComponentRenderer = (props, ctx) => {
  const aria = extractAccessibilityProps(ctx);
  return h(
    'article',
    {
      class: 'ns-card ns-a2ui-card',
      'data-scope': 'card',
      'data-part': 'root',
      'data-variant': 'default',
      'data-a2ui-component': 'Card',
      style: weightStyle(props.weight),
      ...aria,
    },
    h(
      'div',
      { class: 'ns-card__body', 'data-scope': 'card', 'data-part': 'body' },
      ctx.renderChild(props.child),
    ),
  );
};

function BasicTabsView(
  { tabs, weight, ctx }: {
    readonly tabs: readonly { readonly title?: unknown; readonly child?: unknown }[];
    readonly weight: unknown;
    readonly ctx: A2uiRenderContext;
  },
): JSX.Element {
  const [activeIndex, setActiveIndex] = useState(0);
  const safeIndex = tabs.length > 0 ? Math.min(activeIndex, tabs.length - 1) : 0;
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      class: 'ns-tabs ns-a2ui-tabs',
      'data-a2ui-component': 'Tabs',
      style: weightStyle(weight),
      ...aria,
    },
    h(
      'div',
      { role: 'tablist', class: 'ns-tabs__list' },
      tabs.map((tab, index) => {
        const selected = index === safeIndex;
        const label = readTextValue(ctx.readDynamicValue(tab.title)) || `Tab ${index + 1}`;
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
          label,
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

const renderTabs: A2uiComponentRenderer = (props, ctx) => {
  const rawTabs = Array.isArray(props.tabs)
    ? (props.tabs as readonly { readonly title?: unknown; readonly child?: unknown }[])
    : [];
  return h(BasicTabsView, { tabs: rawTabs, weight: props.weight, ctx });
};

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
  const aria = extractAccessibilityProps(ctx);

  const openModal = (): void => {
    setOpen(true);
    const el = dialogRef.current;
    if (el && typeof el.showModal === 'function' && !el.open) {
      el.showModal();
    }
  };

  const closeModal = (): void => {
    setOpen(false);
    const el = dialogRef.current;
    if (el && typeof el.close === 'function' && el.open) {
      el.close();
    }
  };

  return h(
    'div',
    {
      class: 'ns-a2ui-modal',
      'data-a2ui-component': 'Modal',
      'data-state': open ? 'open' : 'closed',
      style: weightStyle(weight),
      ...aria,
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
  const rawOrientation = Object.hasOwn(props, 'axis') ? props['axis'] : undefined;
  const orientation = rawOrientation === 'vertical' ? 'vertical' : 'horizontal';
  const aria = extractAccessibilityProps(ctx);
  return h('hr', {
    role: 'separator',
    'aria-orientation': orientation,
    class: 'ns-separator ns-a2ui-divider',
    'data-a2ui-component': 'Divider',
    'data-orientation': orientation,
    style: weightStyle(props.weight),
    ...aria,
  });
};

/** Pre-built registry entries covering all 18 official A2UI Basic Catalog v1.0 components. */
export const BASIC_CATALOG_COMPONENT_ENTRIES: readonly A2uiComponentRegistryEntry[] = Object.freeze(
  [
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Text', renderer: renderText },
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Image', renderer: renderImage },
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Icon', renderer: renderIcon },
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Video', renderer: renderVideo },
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'AudioPlayer', renderer: renderAudioPlayer },
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Row', renderer: renderRow },
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Column', renderer: renderColumn },
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'List', renderer: renderList },
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Card', renderer: renderCard },
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Tabs', renderer: renderTabs },
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Modal', renderer: renderModal },
    { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Divider', renderer: renderDivider },
    ...BASIC_INPUT_COMPONENT_ENTRIES,
  ],
);

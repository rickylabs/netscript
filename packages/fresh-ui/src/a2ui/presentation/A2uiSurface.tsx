/**
 * `<A2uiSurface>` — Preact + `@preact/signals` reactive A2UI v1.0 surface renderer.
 *
 * @module
 */

import { type ComponentChildren, h } from 'preact';
import { useEffect, useMemo } from 'preact/hooks';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  type A2uiAction,
  type A2uiCatalogDefinition,
  type A2uiCheckRule,
  type A2uiComponentNode,
  type A2uiDataScope,
  type A2uiSurfaceState,
  type A2uiSurfaceStore,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
  createOriginCheckedLinkPolicy,
  type OriginCheckedLinkPolicy,
} from '@netscript/ai/a2ui';
import {
  type A2uiActionRuntime,
  dispatchA2uiAction,
  emitSurfaceError,
  evaluateA2uiChecks,
} from '../application/action-dispatcher.ts';
import {
  A2UI_DEFAULT_MAX_DEPTH,
  A2UI_DEFAULT_MAX_NODES,
  type A2uiCheckEvaluation,
  type A2uiComponentRegistry,
  type A2uiFallbackRenderer,
  type A2uiRenderChildren,
  type A2uiRenderContext,
  type A2uiRenderNode,
  type A2uiSurfaceFallbackReason,
  type A2uiSurfaceProps,
  asA2uiChildList,
  isTemplateChildList,
} from '../domain/registry-types.ts';
import {
  type A2uiSurfaceSignalBridge,
  createA2uiSurfaceSignalBridge,
  normalizeScopedPointer,
} from '../domain/signal-bridge.ts';
import { Icon } from '../../presentation/primitives.tsx';
import { resolveStatusTone } from '../../presentation/status-tones.ts';
import { createFreshUiA2uiRegistry } from './fresh-ui-components.tsx';

interface SurfaceRuntimeBag extends A2uiActionRuntime {
  readonly signalBridge: A2uiSurfaceSignalBridge;
  readonly registry: A2uiComponentRegistry;
  readonly linkPolicy: OriginCheckedLinkPolicy;
  readonly maxDepth: number;
  readonly maxNodes: number;
  readonly renderedSlots: Set<string>;
  readonly guestReadablePaths?: ReadonlySet<string>;
  readonly fallbackRenderer?: A2uiFallbackRenderer;
}

function normalizeLimit(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value < 1) return fallback;
  return Math.floor(value);
}

function renderDefaultFallback(info: {
  readonly reason: A2uiSurfaceFallbackReason;
  readonly componentId?: string;
  readonly componentName?: string;
  readonly catalogId?: string;
}): A2uiRenderNode {
  return h(
    'div',
    {
      role: 'status',
      class: 'ns-a2ui-fallback',
      'data-a2ui-fallback': info.reason,
      'data-a2ui-component-id': info.componentId,
      'data-a2ui-component-name': info.componentName,
    },
    'Unable to render A2UI component.',
  );
}

function renderFallbackNode(
  runtime: SurfaceRuntimeBag,
  info: {
    readonly reason: A2uiSurfaceFallbackReason;
    readonly componentId?: string;
    readonly componentName?: string;
    readonly catalogId?: string;
  },
): A2uiRenderNode {
  try {
    return runtime.fallbackRenderer ? runtime.fallbackRenderer(info) : renderDefaultFallback(info);
  } catch {
    return renderDefaultFallback(info);
  }
}

interface A2uiNodeViewProps {
  readonly componentId: string;
  readonly slotKey: string;
  readonly depth: number;
  readonly ancestors: readonly string[];
  readonly scopes: readonly A2uiDataScope[];
  readonly runtime: SurfaceRuntimeBag;
  readonly structureEpoch: number;
}

function A2uiTemplateListView(
  { componentId, templatePath, parentSlotKey, depth, ancestors, scopes, runtime, structureEpoch }: {
    readonly componentId: string;
    readonly templatePath: string;
    readonly parentSlotKey: string;
    readonly depth: number;
    readonly ancestors: readonly string[];
    readonly scopes: readonly A2uiDataScope[];
    readonly runtime: SurfaceRuntimeBag;
    readonly structureEpoch: number;
  },
): A2uiRenderNode {
  const normalizedPath = normalizeScopedPointer(templatePath, scopes);
  const collection = runtime.signalBridge.getPathSignal(normalizedPath).value;
  const items = Array.isArray(collection) ? collection : [];

  return h(
    'div',
    { class: 'ns-a2ui-template-list', 'data-a2ui-template-path': normalizedPath },
    items.map((_item, index) => {
      const itemBasePath = normalizedPath === '' ? `/${index}` : `${normalizedPath}/${index}`;
      const childScopes: readonly A2uiDataScope[] = [...scopes, { basePath: itemBasePath, index }];
      return h(A2uiNodeView, {
        key: `${componentId}:${index}`,
        componentId,
        slotKey: `${parentSlotKey}/${componentId}[${index}]`,
        depth: depth + 1,
        ancestors,
        scopes: childScopes,
        runtime,
        structureEpoch,
      });
    }),
  );
}

function A2uiNodeView(
  { componentId, slotKey, depth, ancestors, scopes, runtime, structureEpoch }: A2uiNodeViewProps,
): A2uiRenderNode {
  if (depth > runtime.maxDepth) {
    return renderFallbackNode(runtime, { reason: 'max-depth', componentId });
  }
  if (ancestors.includes(componentId)) {
    return renderFallbackNode(runtime, { reason: 'cycle', componentId });
  }
  if (!runtime.renderedSlots.has(slotKey)) {
    if (runtime.renderedSlots.size >= runtime.maxNodes) {
      return renderFallbackNode(runtime, { reason: 'max-nodes', componentId });
    }
    runtime.renderedSlots.add(slotKey);
  }

  const state = runtime.signalBridge.peekState();
  const node: A2uiComponentNode | undefined = state?.components.get(componentId);
  if (!state || !node) {
    return renderFallbackNode(runtime, { reason: 'missing-component', componentId });
  }

  const catalogId = node['@catalogId'] ?? state.catalogId ?? A2UI_BASIC_CATALOG_ID;
  const renderer = runtime.registry.resolve(catalogId, node.component);
  if (!renderer) {
    return renderFallbackNode(runtime, {
      reason: 'unknown-component',
      componentId,
      componentName: node.component,
      catalogId,
    });
  }

  const nextAncestors: readonly string[] = [...ancestors, componentId];

  const renderChild = (childId: unknown): A2uiRenderChildren => {
    if (typeof childId !== 'string' || childId.length === 0) return null;
    return h(A2uiNodeView, {
      key: childId,
      componentId: childId,
      slotKey: `${slotKey}/${childId}`,
      depth: depth + 1,
      ancestors: nextAncestors,
      scopes,
      runtime,
      structureEpoch,
    }) as A2uiRenderNode;
  };

  const renderChildList = (rawChildList: unknown): A2uiRenderChildren => {
    const childList = asA2uiChildList(rawChildList);
    if (!childList) return null;
    if (isTemplateChildList(childList)) {
      return h(A2uiTemplateListView, {
        key: `tpl:${childList.componentId}:${childList.path}`,
        componentId: childList.componentId,
        templatePath: childList.path,
        parentSlotKey: slotKey,
        depth,
        ancestors: nextAncestors,
        scopes,
        runtime,
        structureEpoch,
      }) as A2uiRenderNode;
    }
    return childList.map((id, idx) =>
      h(A2uiNodeView, {
        key: `${id}:${idx}`,
        componentId: id,
        slotKey: `${slotKey}/${id}#${idx}`,
        depth: depth + 1,
        ancestors: nextAncestors,
        scopes,
        runtime,
        structureEpoch,
      }) as A2uiRenderNode
    );
  };

  const readDynamicValue = (value: unknown): unknown =>
    runtime.signalBridge.readDynamicValue(value, scopes, {
      caller: 'renderer',
      userActivated: false,
      linkSource: 'model',
      locale: runtime.locale,
    });

  const writeBoundValue = (binding: unknown, nextValue: unknown): boolean => {
    if (
      typeof binding !== 'object' ||
      binding === null ||
      Array.isArray(binding) ||
      typeof (binding as Record<string, unknown>)['@path'] !== 'string'
    ) {
      return false;
    }
    const targetPath = normalizeScopedPointer(
      (binding as Record<string, unknown>)['@path'] as string,
      scopes,
    );
    const result = runtime.store.processMessage({
      version: A2UI_PROTOCOL_VERSION,
      updateDataModel: {
        surfaceId: state.surfaceId,
        path: targetPath || '/',
        value: nextValue,
      },
    });
    if (!result.ok) {
      for (const err of result.errors) runtime.onError?.(err);
    }
    return result.ok;
  };

  const context: A2uiRenderContext = {
    surfaceId: state.surfaceId,
    catalogId,
    node,
    scopes,
    depth,
    linkPolicy: runtime.linkPolicy,
    readDynamicValue,
    getPathSignal: (path: string) => runtime.signalBridge.getPathSignal(path, scopes),
    writeBoundValue,
    renderChild,
    renderChildList,
    evaluateChecks: (checks: readonly A2uiCheckRule[] | undefined): A2uiCheckEvaluation =>
      evaluateA2uiChecks(checks, readDynamicValue),
    dispatchAction: (action: A2uiAction | undefined, event?: Event): Promise<void> =>
      dispatchA2uiAction({
        runtime,
        surfaceId: state.surfaceId,
        catalogId,
        componentId,
        scopes,
        action,
        event,
      }),
    getSurfaceState: (): A2uiSurfaceState | undefined => runtime.signalBridge.peekState(),
    guestReadablePaths: runtime.guestReadablePaths,
  };

  try {
    return renderer(node, context) as A2uiRenderNode;
  } catch (error) {
    emitSurfaceError(
      runtime,
      state.surfaceId,
      'RENDER_ERROR',
      error instanceof Error ? error.message : String(error),
    );
    return renderFallbackNode(runtime, {
      reason: 'render-error',
      componentId,
      componentName: node.component,
      catalogId,
    });
  }
}

/** Reactive A2UI v1.0 Preact surface host driven by per-path `@preact/signals`. */
export function A2uiSurface(props: A2uiSurfaceProps): A2uiRenderNode {
  const linkPolicy = useMemo(
    () => props.linkPolicy ?? createOriginCheckedLinkPolicy(),
    [props.linkPolicy],
  );
  const registry = useMemo(
    () => props.registry ?? createFreshUiA2uiRegistry(),
    [props.registry],
  );
  const catalogMap = useMemo(() => {
    const map = new Map<string, A2uiCatalogDefinition>();
    map.set(BASIC_CATALOG_DEFINITION.catalogId, BASIC_CATALOG_DEFINITION);
    for (const catalog of props.catalogs ?? []) {
      map.set(catalog.catalogId, catalog);
    }
    return map;
  }, [props.catalogs]);

  const internalStore: A2uiSurfaceStore | undefined = useMemo(() => {
    if (props.store) return undefined;
    const store = createA2uiSurfaceStore({
      catalogs: props.catalogs,
      linkPolicy,
      onOpenUrl: props.onOpenUrl,
      locale: props.locale,
    });
    if (props.messages && props.messages.length > 0) {
      const result = store.processMessages(props.messages);
      if (!result.ok && props.onError) {
        for (const err of result.errors) props.onError(err);
      }
    }
    return store;
  }, [props.store, props.messages, props.catalogs, linkPolicy, props.onOpenUrl, props.locale]);

  const store = props.store ?? internalStore!;
  const signalBridge = useMemo(
    () => createA2uiSurfaceSignalBridge(store, props.surfaceId),
    [store, props.surfaceId],
  );

  useEffect(() => signalBridge.connect(), [signalBridge]);

  const exists = signalBridge.exists.value;
  const structureEpoch = signalBridge.structureVersion.value;

  const runtime: SurfaceRuntimeBag = useMemo(() => ({
    store,
    signalBridge,
    registry,
    catalogs: catalogMap,
    linkPolicy,
    maxDepth: normalizeLimit(props.maxDepth, A2UI_DEFAULT_MAX_DEPTH),
    maxNodes: normalizeLimit(props.maxNodes, A2UI_DEFAULT_MAX_NODES),
    locale: props.locale ?? 'en-US',
    renderedSlots: new Set<string>(),
    guestReadablePaths: props.guestReadablePaths,
    fallbackRenderer: props.fallbackRenderer,
    onAction: props.onAction,
    onCallAgentFunction: props.onCallAgentFunction,
    onError: props.onError,
  }), [
    store,
    signalBridge,
    registry,
    catalogMap,
    linkPolicy,
    props.maxDepth,
    props.maxNodes,
    props.locale,
    props.guestReadablePaths,
    props.fallbackRenderer,
    props.onAction,
    props.onCallAgentFunction,
    props.onError,
    structureEpoch,
  ]);

  const state = signalBridge.peekState();
  const rootClass = props.class ? `ns-a2ui-surface ${props.class}` : 'ns-a2ui-surface';
  const waitingNode = (props.waitingFallback ?? null) as ComponentChildren;
  const errorInfo = props.surfaceError === undefined
    ? undefined
    : typeof props.surfaceError === 'string'
    ? { code: undefined, message: props.surfaceError }
    : props.surfaceError;

  const surfaceState: 'empty' | 'waiting-root' | 'ready' | 'error' = errorInfo
    ? 'error'
    : !exists || !state
    ? 'empty'
    : !state.isRootReady || !state.components.has('root')
    ? 'waiting-root'
    : 'ready';

  const sp = (part: string, extra?: Record<string, unknown>) => ({
    'data-scope': 'a2ui-surface',
    'data-part': part,
    ...extra,
  });
  const cls = (part: string) => `ns-a2ui-surface__${part}`;
  const statusLabels: Readonly<Record<typeof surfaceState, string>> = {
    empty: 'Idle',
    'waiting-root': 'Streaming',
    ready: 'Ready',
    error: 'Error',
  };

  const chromeHeader = props.showChrome
    ? h(
      'header',
      { class: cls('header'), ...sp('header') },
      h(
        'div',
        { class: cls('identity') },
        h('code', { class: cls('id'), ...sp('surface-id') }, props.surfaceId),
        props.presentation
          ? h(
            'span',
            {
              class: cls('mode-badge'),
              ...sp('mode-badge', { 'data-presentation': props.presentation }),
            },
            props.presentation,
          )
          : null,
      ),
      h(
        'span',
        {
          class: cls('status'),
          ...sp('status', {
            'data-state': surfaceState,
            'data-tone': resolveStatusTone(surfaceState),
          }),
        },
        h('span', { class: cls('status-dot'), 'aria-hidden': 'true' }),
        statusLabels[surfaceState],
      ),
    )
    : null;

  const footerNode = props.footer !== undefined && props.footer !== null
    ? h('footer', { class: cls('footer'), ...sp('footer') }, props.footer as ComponentChildren)
    : null;

  const bodyContent: ComponentChildren = surfaceState === 'error' && errorInfo
    ? h(
      'div',
      { role: 'alert', class: cls('error'), ...sp('error-notice') },
      h(
        'span',
        { class: cls('error-icon'), 'aria-hidden': 'true' },
        h(Icon, { name: 'circle-alert', size: 16 }),
      ),
      h(
        'div',
        { class: cls('error-body') },
        h('p', { class: cls('error-message') }, errorInfo.message),
        errorInfo.code ? h('code', { class: cls('error-code') }, errorInfo.code) : null,
      ),
      props.onRetry
        ? h(
          'button',
          {
            type: 'button',
            class: `ns-btn ${cls('retry')}`,
            'data-scope': 'button',
            'data-part': 'root',
            'data-variant': 'outline',
            'data-size': 'sm',
            onClick: () => props.onRetry?.(),
          },
          'Retry',
        )
        : null,
    )
    : surfaceState === 'empty'
    ? waitingNode
    : surfaceState === 'waiting-root'
    ? (waitingNode ?? h(
      'div',
      {
        role: 'status',
        'aria-live': 'polite',
        class: cls('skeleton'),
        ...sp('skeleton'),
      },
      h('div', { class: cls('skeleton-line'), 'data-line': 'title' }),
      h('div', { class: cls('skeleton-line'), 'data-line': 'body' }),
      h('div', { class: cls('skeleton-line'), 'data-line': 'short' }),
      h('span', { class: cls('skeleton-label') }, 'Streaming surface…'),
    ))
    : h(A2uiNodeView, {
      key: 'root',
      componentId: 'root',
      slotKey: 'root',
      depth: 0,
      ancestors: [],
      scopes: [],
      runtime,
      structureEpoch,
    });

  return h(
    'div',
    {
      class: rootClass,
      ...sp('surface', {
        'data-a2ui-surface-id': props.surfaceId,
        'data-a2ui-state': surfaceState,
        ...(props.presentation ? { 'data-a2ui-presentation': props.presentation } : {}),
        ...(surfaceState === 'ready' && state
          ? { 'data-a2ui-catalog': state.catalogId ?? A2UI_BASIC_CATALOG_ID }
          : {}),
      }),
    },
    chromeHeader,
    h('div', { class: cls('body'), ...sp('body') }, bodyContent),
    footerNode,
  );
}

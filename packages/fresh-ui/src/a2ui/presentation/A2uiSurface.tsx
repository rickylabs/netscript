/**
 * `<A2uiSurface>` — Preact + `@preact/signals` reactive A2UI v1.0 surface renderer.
 *
 * @module
 */

import { type ComponentChildren, h } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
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

function evaluateA2uiNode(
  { componentId, slotKey, depth, ancestors, scopes, runtime, structureEpoch }: A2uiNodeViewProps,
  rethrowOnError?: boolean,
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

  const childProps = (
    id: string,
    childSlotKey: string,
    nextDepth: number,
    nextScopes: readonly A2uiDataScope[],
  ): A2uiNodeViewProps => ({
    componentId: id,
    slotKey: childSlotKey,
    depth: nextDepth,
    ancestors: nextAncestors,
    scopes: nextScopes,
    runtime,
    structureEpoch,
  });

  const renderChild = (childId: unknown): A2uiRenderChildren =>
    typeof childId === 'string' && childId.length > 0
      ? (h(A2uiNodeView, {
        key: childId,
        ...childProps(childId, `${slotKey}/${childId}`, depth + 1, scopes),
      }) as A2uiRenderNode)
      : null;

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
        ...childProps(id, `${slotKey}/${id}#${idx}`, depth + 1, scopes),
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
    const msg = error instanceof Error ? error.message : String(error);
    emitSurfaceError(runtime, state.surfaceId, 'RENDER_ERROR', msg);
    if (rethrowOnError) throw error;
    return renderFallbackNode(runtime, {
      reason: 'render-error',
      componentId,
      componentName: node.component,
      catalogId,
    });
  }
}

function A2uiNodeView(props: A2uiNodeViewProps): A2uiRenderNode {
  return evaluateA2uiNode(props);
}

/** Reactive A2UI v1.0 Preact surface host driven by per-path `@preact/signals`. */
export function A2uiSurface(p: A2uiSurfaceProps): A2uiRenderNode {
  const linkPolicy = useMemo(() => p.linkPolicy ?? createOriginCheckedLinkPolicy(), [p.linkPolicy]);
  const registry = useMemo(() => p.registry ?? createFreshUiA2uiRegistry(), [p.registry]);
  const catalogMap = useMemo(() => {
    const map = new Map<string, A2uiCatalogDefinition>([
      [BASIC_CATALOG_DEFINITION.catalogId, BASIC_CATALOG_DEFINITION],
    ]);
    for (const catalog of p.catalogs ?? []) map.set(catalog.catalogId, catalog);
    return map;
  }, [p.catalogs]);

  const internalStore: A2uiSurfaceStore | undefined = useMemo(() => {
    if (p.store) return undefined;
    const s = createA2uiSurfaceStore({
      catalogs: p.catalogs,
      linkPolicy,
      onOpenUrl: p.onOpenUrl,
      locale: p.locale,
    });
    if (p.messages?.length) {
      const r = s.processMessages(p.messages);
      if (!r.ok && p.onError) { for (const err of r.errors) p.onError(err); }
    }
    return s;
  }, [p.store, p.messages, p.catalogs, linkPolicy, p.onOpenUrl, p.locale]);

  const store = p.store ?? internalStore!;
  const signalBridge = useMemo(
    () => createA2uiSurfaceSignalBridge(store, p.surfaceId),
    [store, p.surfaceId],
  );

  useEffect(() => signalBridge.connect(), [signalBridge]);

  const [retrySeq, setRetrySeq] = useState(0);
  const exists = signalBridge.exists.value;
  const structureEpoch = signalBridge.structureVersion.value;

  const runtime: SurfaceRuntimeBag = useMemo(() => ({
    store,
    signalBridge,
    registry,
    catalogs: catalogMap,
    linkPolicy,
    maxDepth: normalizeLimit(p.maxDepth, A2UI_DEFAULT_MAX_DEPTH),
    maxNodes: normalizeLimit(p.maxNodes, A2UI_DEFAULT_MAX_NODES),
    locale: p.locale ?? 'en-US',
    renderedSlots: new Set<string>(),
    guestReadablePaths: p.guestReadablePaths,
    fallbackRenderer: p.fallbackRenderer,
    onAction: p.onAction,
    onCallAgentFunction: p.onCallAgentFunction,
    onError: p.onError,
  }), [
    store,
    signalBridge,
    registry,
    catalogMap,
    linkPolicy,
    p.maxDepth,
    p.maxNodes,
    p.locale,
    p.guestReadablePaths,
    p.fallbackRenderer,
    p.onAction,
    p.onCallAgentFunction,
    p.onError,
    structureEpoch,
    retrySeq,
  ]);

  const state = signalBridge.peekState();
  const rootClass = p.class ? `ns-a2ui-surface ${p.class}` : 'ns-a2ui-surface';
  const waitingNode = (p.waitingFallback ?? null) as ComponentChildren;
  let errorInfo: { readonly code?: string; readonly message: string } | undefined =
    p.surfaceError === undefined
      ? undefined
      : typeof p.surfaceError === 'string'
      ? { code: undefined, message: p.surfaceError }
      : p.surfaceError;

  let renderedRoot: ComponentChildren = null;
  let surfaceState: 'empty' | 'waiting-root' | 'ready' | 'error' = errorInfo
    ? 'error'
    : !exists || !state
    ? 'empty'
    : !state.isRootReady || !state.components.has('root')
    ? 'waiting-root'
    : 'ready';

  if (surfaceState === 'ready') {
    runtime.renderedSlots.clear();
    try {
      renderedRoot = evaluateA2uiNode(
        {
          componentId: 'root',
          slotKey: 'root',
          depth: 0,
          ancestors: [],
          scopes: [],
          runtime,
          structureEpoch,
        },
        true,
      ) as ComponentChildren;
    } catch (error) {
      surfaceState = 'error';
      errorInfo = {
        code: 'RENDER_ERROR',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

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

  const chromeHeader = p.showChrome
    ? h(
      'header',
      { class: cls('header'), ...sp('header') },
      h(
        'div',
        { class: cls('identity') },
        h('code', { class: cls('id'), ...sp('surface-id') }, p.surfaceId),
        p.presentation
          ? h(
            'span',
            {
              class: cls('mode-badge'),
              ...sp('mode-badge', { 'data-presentation': p.presentation }),
            },
            p.presentation,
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

  const footerNode = p.footer !== undefined && p.footer !== null
    ? h('footer', { class: cls('footer'), ...sp('footer') }, p.footer as ComponentChildren)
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
      p.onRetry
        ? h(
          'button',
          {
            type: 'button',
            class: `ns-btn ${cls('retry')}`,
            'data-scope': 'button',
            'data-part': 'root',
            'data-variant': 'outline',
            'data-size': 'sm',
            onClick: () => {
              setRetrySeq((n) => n + 1);
              p.onRetry?.();
            },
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
      { role: 'status', 'aria-live': 'polite', class: cls('skeleton'), ...sp('skeleton') },
      ...(['title', 'body', 'short'] as const).map((line) =>
        h('div', { class: cls('skeleton-line'), 'data-line': line })
      ),
      h('span', { class: cls('skeleton-label') }, 'Streaming surface…'),
    ))
    : renderedRoot;

  return h(
    'div',
    {
      class: rootClass,
      ...sp('surface', {
        'data-a2ui-surface-id': p.surfaceId,
        'data-a2ui-state': surfaceState,
        ...(p.presentation ? { 'data-a2ui-presentation': p.presentation } : {}),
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

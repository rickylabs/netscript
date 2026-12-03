/**
 * `<McpAppFrame>` — Hardened two-origin MCP Apps (`io.modelcontextprotocol/ui`, `2026-01-26`)
 * Preact host wrapping `@modelcontextprotocol/ext-apps@2.0.4/app-bridge` (`AppBridge`).
 *
 * @module
 */

import { type ComponentChildren, h } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AppBridge, type McpUiHostContext } from '@modelcontextprotocol/ext-apps/app-bridge';
import { createOriginCheckedLinkPolicy } from '@netscript/ai/a2ui';
import {
  clampWidgetDimensions,
  createDimensionThrottle,
  normalizeMcpUiPermissions,
  sanitizeMcpUiCsp,
} from '@netscript/ai/mcp-apps';
import { Icon } from '../../presentation/primitives.tsx';
import type { A2uiRenderNode } from '../../a2ui/domain/registry-types.ts';
import { OriginCheckedPostMessageTransport } from '../adapters/origin-checked-transport.ts';
import {
  buildMcpUiHostContext,
  computeMcpAppFrameAttributes,
  hasTransientUserActivation,
  MCP_APP_INNER_GUEST_SANDBOX,
  MCP_APP_OUTER_PROXY_SANDBOX,
  type McpAppFrameIframeAttributes,
  resolveCurrentHostOrigin,
  toSdkCsp,
  toSdkListResourcesResult,
  toSdkPermissions,
  toSdkReadResourceResult,
  toSdkToolResult,
} from '../adapters/sdk-bridge-helpers.ts';
import {
  MCP_APP_DEFAULT_MAX_OUTSTANDING_REQUESTS,
  type McpAppBridgeStatus,
  type McpAppFrameProps,
} from '../domain/types.ts';

export {
  computeMcpAppFrameAttributes,
  MCP_APP_INNER_GUEST_SANDBOX,
  MCP_APP_OUTER_PROXY_SANDBOX,
  type McpAppFrameIframeAttributes,
};

function serializeToolInput(value: Readonly<Record<string, unknown>>): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

function extractOriginHostname(origin: string): string {
  try {
    return new URL(origin).hostname;
  } catch {
    return origin;
  }
}

/** Internal frame component supporting per-mount guest echo suppression without mutating `toolInput`. */
export function McpAppFrameInternal(
  props: McpAppFrameProps & {
    readonly suppressedToolInputJsonRef?: { current: string | undefined };
  },
): A2uiRenderNode {
  const { suppressedToolInputJsonRef, ...fp } = props;
  const theme = fp.theme ?? 'studio-utility';
  const colorScheme = fp.colorScheme ?? 'light';
  const initialHeight = fp.initialHeight !== undefined && Number.isFinite(fp.initialHeight)
    ? clampWidgetDimensions({ height: fp.initialHeight }).height ?? 320
    : 320;

  const [height, setHeight] = useState<number>(initialHeight);
  const [status, setStatus] = useState<McpAppBridgeStatus>(
    fp.resourceHtml === undefined ? 'waiting-resource' : 'mounting',
  );
  const [initialized, setInitialized] = useState<boolean>(false);
  const [errorDetail, setErrorDetail] = useState<
    { readonly code: string; readonly message: string } | null
  >(null);
  const [uncontrolledDisplayMode, setUncontrolledDisplayMode] = useState<'inline' | 'fullscreen'>(
    fp.displayMode ?? 'inline',
  );

  const displayMode = fp.displayMode ?? uncontrolledDisplayMode;

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bridgeRef = useRef<AppBridge | null>(null);
  const lastSentToolInputJsonRef = useRef<string | undefined>(undefined);
  const propsRef = useRef<McpAppFrameProps>(fp);
  propsRef.current = fp;

  const computed = useMemo(
    () =>
      computeMcpAppFrameAttributes({
        sandboxProxyUrl: fp.sandboxProxyUrl,
        resourceUri: fp.resourceUri,
        resourceHtml: fp.resourceHtml,
        permissions: fp.permissions,
        title: fp.title,
        hostOrigin: fp.hostOrigin,
      }),
    [fp.sandboxProxyUrl, fp.resourceUri, fp.resourceHtml, fp.permissions, fp.title, fp.hostOrigin],
  );

  const linkPolicy = useMemo(
    () => fp.linkPolicy ?? createOriginCheckedLinkPolicy(),
    [fp.linkPolicy],
  );

  const rootClass = fp.class ? `ns-mcp-app-frame ${fp.class}` : 'ns-mcp-app-frame';

  const setDisplayMode = (next: 'inline' | 'fullscreen'): void => {
    if (fp.displayMode === undefined) setUncontrolledDisplayMode(next);
    fp.onDisplayModeChange?.(next);
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (displayMode === 'fullscreen') {
      if (typeof dialog.showModal === 'function' && !dialog.open) {
        try {
          dialog.showModal();
        } catch {
          // Minimal test DOMs fall back cleanly via data-display-mode.
        }
      }
    } else if (typeof dialog.close === 'function' && dialog.open) {
      dialog.close();
    }
  }, [displayMode]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !initialized) return;
    try {
      void bridge.sendHostContextChange(
        buildMcpUiHostContext(theme, colorScheme, fp.customStylesBundle),
      );
    } catch (error) {
      propsRef.current.onError?.({
        code: 'HOST_CONTEXT_SYNC_FAILED',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, [theme, colorScheme, fp.customStylesBundle, initialized]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !initialized || fp.toolInput === undefined) return;
    const nextJson = serializeToolInput(fp.toolInput);
    const alreadySyncedThisBridge = lastSentToolInputJsonRef.current !== undefined;
    if (alreadySyncedThisBridge && nextJson !== undefined) {
      if (nextJson === lastSentToolInputJsonRef.current) return;
      if (suppressedToolInputJsonRef?.current === nextJson) {
        suppressedToolInputJsonRef.current = undefined;
        lastSentToolInputJsonRef.current = nextJson;
        return;
      }
    }
    if (suppressedToolInputJsonRef && suppressedToolInputJsonRef.current === nextJson) {
      suppressedToolInputJsonRef.current = undefined;
    }
    lastSentToolInputJsonRef.current = nextJson;
    void bridge.sendToolInput({ arguments: { ...fp.toolInput } });
  }, [fp.toolInput, initialized]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !initialized || fp.toolInputPartial === undefined) return;
    void bridge.sendToolInputPartial({ arguments: { ...fp.toolInputPartial } });
  }, [fp.toolInputPartial, initialized]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !initialized || fp.toolResult === undefined) return;
    void bridge.sendToolResult(toSdkToolResult(fp.toolResult));
  }, [fp.toolResult, initialized]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !initialized || fp.toolCancelled === undefined) return;
    void bridge.sendToolCancelled({ reason: fp.toolCancelled.reason });
  }, [fp.toolCancelled, initialized]);

  useEffect(() => {
    lastSentToolInputJsonRef.current = undefined;
    setErrorDetail(null);
    if (!computed.ok) {
      setStatus('blocked');
      setErrorDetail({ code: 'INVALID_SANDBOX_PROXY_URL', message: computed.reason });
      propsRef.current.onError?.({ code: 'INVALID_SANDBOX_PROXY_URL', message: computed.reason });
      return;
    }
    if (fp.resourceHtml === undefined) {
      setStatus('waiting-resource');
      setInitialized(false);
      return;
    }
    if (typeof document === 'undefined' || typeof globalThis.addEventListener !== 'function') {
      return;
    }
    const contentWindow = iframeRef.current?.contentWindow;
    if (!contentWindow) return;

    let disposed = false;
    setStatus('mounting');
    setInitialized(false);

    let initialHostContext: McpUiHostContext;
    try {
      const cur = propsRef.current;
      initialHostContext = buildMcpUiHostContext(
        cur.theme ?? 'studio-utility',
        cur.colorScheme ?? 'light',
        cur.customStylesBundle,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setStatus('error');
      setErrorDetail({ code: 'INVALID_HOST_STYLES', message: msg });
      propsRef.current.onError?.({ code: 'INVALID_HOST_STYLES', message: msg });
      return;
    }

    const cur0 = propsRef.current;
    const hostOrigin = resolveCurrentHostOrigin(cur0.hostOrigin);
    const disallowedOrigins = [
      ...(cur0.disallowedCspOrigins ?? []),
      computed.origin,
      ...(hostOrigin ? [hostOrigin] : []),
    ];
    const sanitizedCsp = sanitizeMcpUiCsp(cur0.csp, { disallowedOrigins });
    const normalizedPermissions = normalizeMcpUiPermissions(cur0.permissions);

    const bridge = new AppBridge(
      null,
      cur0.hostInfo ?? { name: 'netscript-fresh-ui', version: '0.0.10' },
      {
        openLinks: cur0.onOpenLink ? {} : undefined,
        serverTools: cur0.onCallTool ? {} : undefined,
        serverResources: cur0.onReadResource || cur0.onListResources ? {} : undefined,
        downloadFile: cur0.onDownloadFile ? {} : undefined,
        message: cur0.onMessage ? { text: {} } : undefined,
        updateModelContext: cur0.onUpdateModelContext ? { text: {} } : undefined,
      },
      { hostContext: initialHostContext },
    );
    bridgeRef.current = bridge;

    const dimensionThrottle = createDimensionThrottle();
    let pendingResizeTimer: ReturnType<typeof setTimeout> | undefined;

    const applyClampedDimensions = (
      dims: { readonly width?: number; readonly height?: number },
    ): void => {
      if (disposed) return;
      if (dims.height !== undefined) setHeight(dims.height);
      propsRef.current.onSizeChange?.(dims);
    };

    const scheduleResize = (
      input: { readonly width?: unknown; readonly height?: unknown },
    ): void => {
      const immediate = dimensionThrottle.accept(input);
      if (immediate) {
        if (pendingResizeTimer !== undefined) {
          clearTimeout(pendingResizeTimer);
          pendingResizeTimer = undefined;
        }
        applyClampedDimensions(immediate);
        return;
      }
      const waitMs = dimensionThrottle.remainingMs();
      if (waitMs !== null && pendingResizeTimer === undefined) {
        pendingResizeTimer = setTimeout(() => {
          pendingResizeTimer = undefined;
          const flushed = dimensionThrottle.flush();
          if (flushed) applyClampedDimensions(flushed);
        }, Math.max(1, waitMs));
      }
    };

    bridge.onsandboxready = () => {
      if (disposed || propsRef.current.resourceHtml === undefined) return;
      setStatus('proxy-ready');
      void bridge.sendSandboxResourceReady({
        html: propsRef.current.resourceHtml,
        sandbox: MCP_APP_INNER_GUEST_SANDBOX,
        csp: toSdkCsp(sanitizedCsp),
        permissions: toSdkPermissions(normalizedPermissions),
      });
    };

    bridge.oninitialized = () => {
      if (disposed) return;
      setStatus('initialized');
      setInitialized(true);
      propsRef.current.onInitialized?.();
    };

    bridge.onsizechange = (params) => {
      if (!disposed) scheduleResize({ width: params.width, height: params.height });
    };

    bridge.onopenlink = async (params) => {
      const decision = linkPolicy.evaluate({
        url: params.url,
        source: 'model',
        requireUserActivation: true,
        userActivated: hasTransientUserActivation(),
      });
      if (!decision.allowed) {
        propsRef.current.onError?.({
          code: 'OPEN_LINK_DENIED',
          message: `Blocked ui/open-link (${decision.reason}).`,
        });
        return { isError: true };
      }
      if (!propsRef.current.onOpenLink) return { isError: true };
      await propsRef.current.onOpenLink(decision.url);
      return { isError: false };
    };

    bridge.ondownloadfile = async (params) => {
      if (!propsRef.current.onDownloadFile) {
        propsRef.current.onError?.({
          code: 'DOWNLOAD_DENIED',
          message: 'ui/download-file requires an explicit host confirmation callback.',
        });
        return { isError: true };
      }
      const rawContents = Array.isArray(params.contents) ? params.contents : [];
      const confirmed = await propsRef.current.onDownloadFile({
        contents: rawContents.map((entry) => ({ ...entry })),
      });
      return { isError: !confirmed };
    };

    bridge.oncalltool = async (params) => {
      if (!propsRef.current.onCallTool) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Tool invocation is not permitted by host policy.' }],
        };
      }
      return toSdkToolResult(
        await propsRef.current.onCallTool({ name: params.name, arguments: params.arguments }),
      );
    };

    bridge.onreadresource = async (params) =>
      propsRef.current.onReadResource
        ? toSdkReadResourceResult(await propsRef.current.onReadResource({ uri: params.uri }))
        : { contents: [] };

    bridge.onlistresources = async () =>
      propsRef.current.onListResources
        ? toSdkListResourcesResult(await propsRef.current.onListResources())
        : { resources: [] };

    bridge.onmessage = async (params) =>
      propsRef.current.onMessage
        ? await propsRef.current.onMessage({ ...params })
        : { isError: true };

    bridge.onupdatemodelcontext = async (params) => {
      if (propsRef.current.onUpdateModelContext) {
        await propsRef.current.onUpdateModelContext({ ...params });
      }
      return {};
    };

    bridge.onrequestdisplaymode = async (params) => {
      const requestedMode = params.mode === 'fullscreen' || params.mode === 'pip'
        ? params.mode
        : 'inline';
      if (propsRef.current.onRequestDisplayMode) {
        const resolved = await propsRef.current.onRequestDisplayMode(requestedMode);
        if (resolved === 'fullscreen' || resolved === 'inline') setDisplayMode(resolved);
        return { mode: resolved };
      }
      if (requestedMode === 'fullscreen' || requestedMode === 'inline') {
        setDisplayMode(requestedMode);
        return { mode: requestedMode };
      }
      return { mode: 'inline' };
    };

    const transport = new OriginCheckedPostMessageTransport({
      sandboxOrigin: computed.origin,
      targetWindow: contentWindow,
      maxOutstandingRequests: cur0.maxOutstandingRequests ??
        MCP_APP_DEFAULT_MAX_OUTSTANDING_REQUESTS,
      onRejectedMessage: (rejection) => {
        propsRef.current.onError?.({ code: rejection.code, message: rejection.message });
      },
    });

    void bridge.connect(transport).catch((error: unknown) => {
      if (disposed) return;
      const msg = error instanceof Error ? error.message : String(error);
      setStatus('error');
      setErrorDetail({ code: 'BRIDGE_CONNECT_FAILED', message: msg });
      propsRef.current.onError?.({ code: 'BRIDGE_CONNECT_FAILED', message: msg });
    });

    return () => {
      disposed = true;
      if (pendingResizeTimer !== undefined) {
        clearTimeout(pendingResizeTimer);
        pendingResizeTimer = undefined;
      }
      bridgeRef.current = null;
      void bridge.teardownResource({}).catch(() => undefined).finally(() => {
        void bridge.close().catch(() => undefined);
      });
    };
  }, [computed.ok ? computed.attributes.key : 'invalid', fp.resourceHtml, linkPolicy]);

  const fallbackNode = fp.fallback as ComponentChildren;
  const effectiveState: McpAppBridgeStatus = !computed.ok
    ? 'blocked'
    : fp.resourceHtml === undefined
    ? 'waiting-resource'
    : status;
  const isVerifiedReady = effectiveState === 'initialized' && computed.ok;
  const isConnecting = effectiveState === 'mounting' || effectiveState === 'proxy-ready';
  const displayUri = fp.resourceUri ?? fp.title ?? 'MCP App';
  const verifiedHost = computed.ok ? extractOriginHostname(computed.origin) : '';

  const p = (part: string, x?: Record<string, unknown>) => ({
    'data-scope': 'mcp-app-frame',
    'data-part': part,
    ...x,
  });
  const c = (el: string) => `ns-mcp-app-frame__${el}`;

  const statusNode = isVerifiedReady
    ? h('span', { class: c('trust'), ...p('trust') }, `Sandboxed · ${verifiedHost}`)
    : effectiveState === 'waiting-resource'
    ? h('span', { class: c('status-label'), ...p('status-label') }, 'Verifying origin…')
    : isConnecting
    ? h(
      'span',
      { class: c('status-label'), ...p('status-label', { title: 'ui/initialize' }) },
      'Connecting…',
    )
    : h(
      'span',
      { class: c('status-label'), ...p('status-label', { 'data-tone': 'danger' }) },
      effectiveState === 'blocked' ? 'Blocked' : 'Unavailable',
    );

  const chrome = h(
    'header',
    { class: c('chrome'), ...p('chrome') },
    h(
      'div',
      { class: c('source-row'), ...p('source-row') },
      h(
        'span',
        {
          class: c('globe'),
          ...p('globe', { 'data-state': effectiveState, 'aria-hidden': 'true' }),
        },
        h(Icon, {
          name: effectiveState === 'blocked'
            ? 'shield-x'
            : effectiveState === 'error'
            ? 'circle-alert'
            : 'globe',
          size: 14,
        }),
      ),
      h('span', { class: c('uri'), ...p('uri', { title: displayUri }) }, displayUri),
    ),
    h(
      'div',
      { class: c('chrome-meta'), ...p('chrome-meta') },
      statusNode,
      computed.ok
        ? h('span', {
          class: c('token-sync'),
          ...p('token-sync', { title: `two-origin · 76 vars · ${theme} (${colorScheme})` }),
        }, '76 vars')
        : null,
      displayMode === 'fullscreen'
        ? h('span', { class: c('esc-hint'), 'data-part': 'esc-hint' }, 'Esc')
        : null,
      isVerifiedReady
        ? h(
          'button',
          {
            type: 'button',
            class: c('display-toggle'),
            ...p('display-toggle', {
              'aria-label': displayMode === 'fullscreen' ? 'Exit fullscreen' : 'Enter fullscreen',
              title: displayMode === 'fullscreen' ? 'Exit fullscreen (Esc)' : 'Enter fullscreen',
            }),
            onClick: () => setDisplayMode(displayMode === 'fullscreen' ? 'inline' : 'fullscreen'),
          },
          h(Icon, { name: displayMode === 'fullscreen' ? 'minimize-2' : 'maximize-2', size: 14 }),
          displayMode === 'fullscreen' ? h('span', null, 'Exit fullscreen') : null,
        )
        : null,
    ),
  );

  const renderNotice = (
    st: 'blocked' | 'error',
    icon: 'shield-x' | 'circle-alert',
    msg: ComponentChildren,
    code?: string,
  ): ComponentChildren =>
    h(
      'div',
      { role: 'alert', class: c('error-notice'), ...p('error-notice', { 'data-state': st }) },
      h(
        'span',
        { class: c('notice-icon'), 'aria-hidden': 'true' },
        h(Icon, { name: icon, size: 18 }),
      ),
      h(
        'div',
        { class: c('notice-body') },
        h('p', { class: c('notice-message') }, msg),
        code ? h('code', { class: c('error-code'), ...p('error-code') }, code) : null,
      ),
    );

  const renderSkeleton = (caption: ComponentChildren, overlay?: boolean): ComponentChildren =>
    h(
      'div',
      {
        role: 'status',
        'aria-live': 'polite',
        class: c('loading-skeleton'),
        ...p('loading-skeleton', overlay ? { 'data-overlay': 'true' } : undefined),
      },
      h('div', { class: c('skeleton-bar'), 'data-width': 'wide' }),
      h('div', { class: c('skeleton-bar'), 'data-width': 'mid' }),
      overlay ? null : h('div', { class: c('skeleton-bar'), 'data-width': 'short' }),
      h('p', { class: c('loading-caption') }, caption),
    );

  let viewportContent: ComponentChildren;
  if (!computed.ok) {
    viewportContent = renderNotice(
      'blocked',
      'shield-x',
      fallbackNode ?? `MCP App blocked: ${computed.reason}`,
      'INVALID_SANDBOX_PROXY_URL',
    );
  } else if (fp.resourceHtml === undefined) {
    viewportContent = renderSkeleton(fallbackNode ?? 'Loading MCP App resource…');
  } else if (effectiveState === 'error') {
    viewportContent = renderNotice(
      'error',
      'circle-alert',
      errorDetail?.message ?? 'Unable to initialize MCP App.',
      errorDetail?.code,
    );
  } else {
    const iframe = h('iframe', {
      key: computed.attributes.key,
      ref: iframeRef,
      class: c('iframe'),
      ...p('frame', { 'data-mcp-app-origin': computed.origin }),
      src: computed.attributes.src,
      title: computed.attributes.title,
      sandbox: computed.attributes.sandbox,
      allow: computed.attributes.allow,
      referrerpolicy: computed.attributes.referrerpolicy,
      style: `--ns-mcp-app-height: ${height}px;`,
    });
    viewportContent = isConnecting ? [iframe, renderSkeleton('Connecting…', true)] : iframe;
  }

  return h(
    'dialog',
    {
      ref: dialogRef,
      class: rootClass,
      ...p('root', {
        'data-mcp-app-state': effectiveState,
        'data-mcp-app-error': !computed.ok
          ? 'INVALID_SANDBOX_PROXY_URL'
          : effectiveState === 'error'
          ? errorDetail?.code
          : undefined,
        'data-mcp-app-theme': theme,
        'data-mcp-app-scheme': colorScheme,
        'data-display-mode': displayMode,
      }),
      onCancel: (event: Event) => {
        event.preventDefault();
        setDisplayMode('inline');
      },
      onClose: () => {
        if (displayMode === 'fullscreen') setDisplayMode('inline');
      },
    },
    chrome,
    h(
      'div',
      { class: c('viewport'), ...p('viewport', { 'data-state': effectiveState }) },
      viewportContent,
    ),
  );
}

/**
 * Hardened two-origin MCP Apps Preact host wrapping `@modelcontextprotocol/ext-apps/app-bridge`.
 */
export function McpAppFrame(props: McpAppFrameProps): A2uiRenderNode {
  return h(McpAppFrameInternal, props);
}

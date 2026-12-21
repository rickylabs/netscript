/**
 * `<McpAppFrame>` — Hardened two-origin MCP Apps (`io.modelcontextprotocol/ui`, `2026-01-26`)
 * Preact host wrapping `@modelcontextprotocol/ext-apps@2.0.4/app-bridge` (`AppBridge`).
 *
 * @module
 */

import { type ComponentChildren, h } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AppBridge } from '@modelcontextprotocol/ext-apps/app-bridge';
import { createOriginCheckedLinkPolicy } from '@netscript/ai/a2ui';
import {
  clampWidgetDimensions,
  createDimensionThrottle,
  normalizeMcpUiPermissions,
  sanitizeMcpUiCsp,
} from '@netscript/ai/mcp-apps';
import { Icon } from '../../presentation/primitives.tsx';
import { FRESH_UI_PACKAGE_VERSION } from '../../package-metadata.generated.ts';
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
  const [bridgeState, setBridgeState] = useState<{
    readonly id: string;
    readonly status: McpAppBridgeStatus;
    readonly error: { readonly code: string; readonly message: string } | null;
  }>({ id: '', status: 'waiting-resource', error: null });
  const [localMode, setLocalMode] = useState<'inline' | 'fullscreen'>(
    fp.displayMode ?? 'inline',
  );

  const displayMode = fp.displayMode ?? localMode;

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bridgeRef = useRef<AppBridge | null>(null);
  const lastInputRef = useRef<string | undefined>(undefined);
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

  const hostStyleCheck = useMemo(() => {
    try {
      return {
        ok: true as const,
        context: buildMcpUiHostContext(theme, colorScheme, fp.customStylesBundle),
      };
    } catch (error) {
      return {
        ok: false as const,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }, [theme, colorScheme, fp.customStylesBundle]);

  const canMount = computed.ok && fp.resourceHtml !== undefined && hostStyleCheck.ok;
  const mountRef = useRef({ on: false, epoch: 0 });
  if (!canMount) mountRef.current.on = false;
  else if (!mountRef.current.on) {
    mountRef.current.on = true;
    mountRef.current.epoch += 1;
  }
  const bridgeIdentity = canMount
    ? `${computed.attributes.key}\0${fp.resourceHtml}\0${mountRef.current.epoch}`
    : '';
  const matchesIdentity = bridgeIdentity !== '' && bridgeState.id === bridgeIdentity;
  const effectiveState: McpAppBridgeStatus = !computed.ok
    ? 'blocked'
    : fp.resourceHtml === undefined
    ? 'waiting-resource'
    : !hostStyleCheck.ok
    ? 'error'
    : matchesIdentity
    ? bridgeState.status
    : 'mounting';
  const activeError = !computed.ok
    ? { code: 'INVALID_SANDBOX_PROXY_URL', message: computed.reason }
    : !hostStyleCheck.ok
    ? { code: 'INVALID_HOST_STYLES', message: hostStyleCheck.message }
    : matchesIdentity
    ? bridgeState.error
    : null;
  const isVerifiedReady = effectiveState === 'initialized' && computed.ok && matchesIdentity;

  const linkPolicy = useMemo(
    () => fp.linkPolicy ?? createOriginCheckedLinkPolicy(),
    [fp.linkPolicy],
  );

  const rootClass = fp.class ? `ns-mcp-app-frame ${fp.class}` : 'ns-mcp-app-frame';

  const setDisplayMode = (next: 'inline' | 'fullscreen'): void => {
    if (fp.displayMode === undefined) setLocalMode(next);
    fp.onDisplayModeChange?.(next);
  };

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    const isModal = typeof d.matches === 'function' && d.matches(':modal');
    if (displayMode === 'fullscreen') {
      if (typeof d.showModal === 'function' && !isModal) {
        if (d.open && typeof d.close === 'function') d.close();
        try {
          d.showModal();
        } catch {
          // Minimal test DOMs fall back cleanly via data-display-mode.
        }
      }
    } else {
      if (isModal && typeof d.close === 'function') d.close();
      if (!d.open && typeof d.setAttribute === 'function') d.setAttribute('open', '');
    }
  }, [displayMode]);

  const emitErr = (code: string, message: string): void => {
    propsRef.current.onError?.({ code, message });
  };

  useEffect(() => {
    if (!hostStyleCheck.ok && computed.ok && fp.resourceHtml !== undefined) {
      emitErr('INVALID_HOST_STYLES', hostStyleCheck.message);
    }
  }, [
    hostStyleCheck.ok,
    hostStyleCheck.ok ? '' : hostStyleCheck.message,
    computed.ok,
    fp.resourceHtml,
  ]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !isVerifiedReady) return;
    if (!hostStyleCheck.ok) {
      emitErr('HOST_CONTEXT_SYNC_FAILED', hostStyleCheck.message);
      return;
    }
    void bridge.sendHostContextChange(hostStyleCheck.context);
  }, [hostStyleCheck, isVerifiedReady]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !isVerifiedReady || fp.toolInput === undefined) return;
    const nextJson = serializeToolInput(fp.toolInput);
    if (lastInputRef.current !== undefined && nextJson !== undefined) {
      if (nextJson === lastInputRef.current) return;
      if (suppressedToolInputJsonRef?.current === nextJson) {
        suppressedToolInputJsonRef.current = undefined;
        lastInputRef.current = nextJson;
        return;
      }
    }
    if (suppressedToolInputJsonRef && suppressedToolInputJsonRef.current === nextJson) {
      suppressedToolInputJsonRef.current = undefined;
    }
    lastInputRef.current = nextJson;
    void bridge.sendToolInput({ arguments: { ...fp.toolInput } });
  }, [fp.toolInput, isVerifiedReady]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !isVerifiedReady) return;
    if (fp.toolInputPartial !== undefined) {
      void bridge.sendToolInputPartial({ arguments: { ...fp.toolInputPartial } });
    }
  }, [fp.toolInputPartial, isVerifiedReady]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (bridge && isVerifiedReady && fp.toolResult !== undefined) {
      void bridge.sendToolResult(toSdkToolResult(fp.toolResult));
    }
  }, [fp.toolResult, isVerifiedReady]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (bridge && isVerifiedReady && fp.toolCancelled !== undefined) {
      void bridge.sendToolCancelled({ reason: fp.toolCancelled.reason });
    }
  }, [fp.toolCancelled, isVerifiedReady]);

  useEffect(() => {
    lastInputRef.current = undefined;
    if (!computed.ok) {
      setBridgeState({
        id: '',
        status: 'blocked',
        error: { code: 'INVALID_SANDBOX_PROXY_URL', message: computed.reason },
      });
      emitErr('INVALID_SANDBOX_PROXY_URL', computed.reason);
      return;
    }
    if (fp.resourceHtml === undefined) {
      setBridgeState({ id: '', status: 'waiting-resource', error: null });
      return;
    }
    if (!hostStyleCheck.ok) return;
    if (typeof document === 'undefined' || typeof globalThis.addEventListener !== 'function') {
      return;
    }
    const contentWindow = iframeRef.current?.contentWindow;
    if (!contentWindow) return;

    let disposed = false;
    const myId = bridgeIdentity;
    setBridgeState({ id: myId, status: 'mounting', error: null });

    const cur = () => propsRef.current;
    const cur0 = cur();
    const hostOrigin = resolveCurrentHostOrigin(cur0.hostOrigin);
    const sanitizedCsp = sanitizeMcpUiCsp(cur0.csp, {
      disallowedOrigins: [
        ...(cur0.disallowedCspOrigins ?? []),
        computed.origin,
        ...(hostOrigin ? [hostOrigin] : []),
      ],
    });
    const normalizedPermissions = normalizeMcpUiPermissions(cur0.permissions);

    const bridge = new AppBridge(
      null,
      cur0.hostInfo ?? { name: 'netscript-fresh-ui', version: FRESH_UI_PACKAGE_VERSION },
      {
        openLinks: cur0.onOpenLink ? {} : undefined,
        serverTools: cur0.onCallTool ? {} : undefined,
        serverResources: cur0.onReadResource || cur0.onListResources ? {} : undefined,
        downloadFile: cur0.onDownloadFile ? {} : undefined,
        message: cur0.onMessage ? { text: {} } : undefined,
        updateModelContext: cur0.onUpdateModelContext ? { text: {} } : undefined,
      },
      { hostContext: hostStyleCheck.context },
    );
    bridgeRef.current = bridge;

    const dimensionThrottle = createDimensionThrottle();
    let pendingResizeTimer: ReturnType<typeof setTimeout> | undefined;

    const applyDims = (dims: { readonly width?: number; readonly height?: number }): void => {
      if (disposed) return;
      if (dims.height !== undefined) setHeight(dims.height);
      cur().onSizeChange?.(dims);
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
        applyDims(immediate);
        return;
      }
      const waitMs = dimensionThrottle.remainingMs();
      if (waitMs !== null && pendingResizeTimer === undefined) {
        pendingResizeTimer = setTimeout(() => {
          pendingResizeTimer = undefined;
          const flushed = dimensionThrottle.flush();
          if (flushed) applyDims(flushed);
        }, Math.max(1, waitMs));
      }
    };

    bridge.onsandboxready = () => {
      const html = cur().resourceHtml;
      if (disposed || html === undefined) return;
      setBridgeState({ id: myId, status: 'proxy-ready', error: null });
      void bridge.sendSandboxResourceReady({
        html,
        sandbox: MCP_APP_INNER_GUEST_SANDBOX,
        csp: toSdkCsp(sanitizedCsp),
        permissions: toSdkPermissions(normalizedPermissions),
      });
    };

    bridge.oninitialized = () => {
      if (disposed) return;
      setBridgeState({ id: myId, status: 'initialized', error: null });
      cur().onInitialized?.();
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
        emitErr('OPEN_LINK_DENIED', `Blocked ui/open-link (${decision.reason}).`);
        return { isError: true };
      }
      const cb = cur().onOpenLink;
      if (!cb) return { isError: true };
      await cb(decision.url);
      return { isError: false };
    };

    bridge.ondownloadfile = async (params) => {
      const cb = cur().onDownloadFile;
      if (!cb) {
        emitErr(
          'DOWNLOAD_DENIED',
          'ui/download-file requires an explicit host confirmation callback.',
        );
        return { isError: true };
      }
      const rawContents = Array.isArray(params.contents) ? params.contents : [];
      return { isError: !(await cb({ contents: rawContents.map((entry) => ({ ...entry })) })) };
    };

    bridge.oncalltool = async (params) => {
      const cb = cur().onCallTool;
      return cb ? toSdkToolResult(await cb({ name: params.name, arguments: params.arguments })) : {
        isError: true,
        content: [{ type: 'text', text: 'Tool invocation is not permitted by host policy.' }],
      };
    };

    bridge.onreadresource = async (params) => {
      const cb = cur().onReadResource;
      return cb ? toSdkReadResourceResult(await cb({ uri: params.uri })) : { contents: [] };
    };

    bridge.onlistresources = async () => {
      const cb = cur().onListResources;
      return cb ? toSdkListResourcesResult(await cb()) : { resources: [] };
    };

    bridge.onmessage = async (params) => {
      const cb = cur().onMessage;
      return cb ? await cb({ ...params }) : { isError: true };
    };

    bridge.onupdatemodelcontext = async (params) => {
      await cur().onUpdateModelContext?.({ ...params });
      return {};
    };

    bridge.onrequestdisplaymode = async (params) => {
      const requestedMode = params.mode === 'fullscreen' || params.mode === 'pip'
        ? params.mode
        : 'inline';
      const c0 = cur();
      if (!c0.onRequestDisplayMode) return { mode: c0.displayMode ?? 'inline' };
      const resolved = await c0.onRequestDisplayMode(requestedMode);
      if (resolved === 'fullscreen' || resolved === 'inline') {
        if (c0.displayMode === undefined) setDisplayMode(resolved);
        else c0.onDisplayModeChange?.(resolved);
      }
      return { mode: resolved };
    };

    const transport = new OriginCheckedPostMessageTransport({
      sandboxOrigin: computed.origin,
      targetWindow: contentWindow,
      maxOutstandingRequests: cur0.maxOutstandingRequests ??
        MCP_APP_DEFAULT_MAX_OUTSTANDING_REQUESTS,
      onRejectedMessage: (r) => emitErr(r.code, r.message),
    });

    void bridge.connect(transport).catch((error: unknown) => {
      if (disposed) return;
      const msg = error instanceof Error ? error.message : String(error);
      setBridgeState({
        id: myId,
        status: 'error',
        error: { code: 'BRIDGE_CONNECT_FAILED', message: msg },
      });
      emitErr('BRIDGE_CONNECT_FAILED', msg);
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
  }, [bridgeIdentity, linkPolicy]);

  const fallbackNode = fp.fallback as ComponentChildren;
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
    ? h(
      'span',
      {
        class: c('trust'),
        ...p('trust', { title: `two-origin · 76 vars · ${theme} (${colorScheme})` }),
      },
      `Sandboxed · ${verifiedHost}`,
    )
    : h(
      'span',
      {
        class: c('status-label'),
        ...p(
          'status-label',
          isConnecting
            ? { title: 'ui/initialize' }
            : effectiveState === 'waiting-resource'
            ? undefined
            : { 'data-tone': 'danger' },
        ),
      },
      effectiveState === 'waiting-resource'
        ? 'Verifying origin…'
        : isConnecting
        ? 'Connecting…'
        : effectiveState === 'blocked'
        ? 'Blocked'
        : 'Unavailable',
    );

  const fsLabel = displayMode === 'fullscreen' ? 'Exit fullscreen' : 'Enter fullscreen';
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
        h(Icon, { name: effectiveState === 'error' ? 'circle-alert' : 'globe', size: 14 }),
      ),
      h('span', { class: c('uri'), ...p('uri', { title: displayUri }) }, displayUri),
    ),
    h(
      'div',
      { class: c('chrome-meta'), ...p('chrome-meta') },
      statusNode,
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
              'aria-label': fsLabel,
              title: displayMode === 'fullscreen' ? `${fsLabel} (Esc)` : fsLabel,
            }),
            onClick: () => setDisplayMode(displayMode === 'fullscreen' ? 'inline' : 'fullscreen'),
          },
          h(Icon, { name: displayMode === 'fullscreen' ? 'minimize-2' : 'maximize-2', size: 14 }),
          displayMode === 'fullscreen' ? h('span', null, fsLabel) : null,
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
      ...(overlay ? ['wide', 'mid'] : ['wide', 'mid', 'short']).map((w) =>
        h('div', { class: c('skeleton-bar'), 'data-width': w })
      ),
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
      activeError?.message ?? 'Unable to initialize MCP App.',
      activeError?.code,
    );
  } else {
    const iframe = h('iframe', {
      key: bridgeIdentity,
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
      open: displayMode === 'inline' ? true : undefined,
      class: rootClass,
      ...p('root', {
        'data-mcp-app-state': effectiveState,
        'data-mcp-app-error': activeError?.code,
        'data-mcp-app-theme': theme,
        'data-mcp-app-scheme': colorScheme,
        'data-display-mode': displayMode,
      }),
      onCancel: (event: Event) => {
        event.preventDefault();
        setDisplayMode('inline');
      },
      onClose: () => {
        if (displayMode === 'fullscreen' && !dialogRef.current?.open) setDisplayMode('inline');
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

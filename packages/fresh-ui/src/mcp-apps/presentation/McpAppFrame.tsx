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

/** Internal frame component supporting per-mount guest echo suppression without mutating `toolInput`. */
export function McpAppFrameInternal(
  props: McpAppFrameProps & {
    readonly suppressedToolInputJsonRef?: { current: string | undefined };
  },
): A2uiRenderNode {
  const { suppressedToolInputJsonRef, ...frameProps } = props;
  const theme = frameProps.theme ?? 'studio-utility';
  const colorScheme = frameProps.colorScheme ?? 'light';
  const initialHeight = frameProps.initialHeight !== undefined &&
      Number.isFinite(frameProps.initialHeight)
    ? clampWidgetDimensions({ height: frameProps.initialHeight }).height ?? 320
    : 320;

  const [height, setHeight] = useState<number>(initialHeight);
  const [status, setStatus] = useState<McpAppBridgeStatus>(
    frameProps.resourceHtml === undefined ? 'waiting-resource' : 'mounting',
  );
  const [initialized, setInitialized] = useState<boolean>(false);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<AppBridge | null>(null);
  const lastSentToolInputJsonRef = useRef<string | undefined>(undefined);
  const propsRef = useRef<McpAppFrameProps>(frameProps);
  propsRef.current = frameProps;

  const computed = useMemo(
    () =>
      computeMcpAppFrameAttributes({
        sandboxProxyUrl: frameProps.sandboxProxyUrl,
        resourceUri: frameProps.resourceUri,
        resourceHtml: frameProps.resourceHtml,
        permissions: frameProps.permissions,
        title: frameProps.title,
        hostOrigin: frameProps.hostOrigin,
      }),
    [
      frameProps.sandboxProxyUrl,
      frameProps.resourceUri,
      frameProps.resourceHtml,
      frameProps.permissions,
      frameProps.title,
      frameProps.hostOrigin,
    ],
  );

  const linkPolicy = useMemo(
    () => frameProps.linkPolicy ?? createOriginCheckedLinkPolicy(),
    [frameProps.linkPolicy],
  );

  const rootClass = frameProps.class ? `ns-mcp-app-frame ${frameProps.class}` : 'ns-mcp-app-frame';

  // Sync live 76-key DTCG host styles to an already-initialized AppBridge on theme/scheme change.
  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !initialized) return;
    try {
      const nextContext = buildMcpUiHostContext(theme, colorScheme, frameProps.customStylesBundle);
      void bridge.sendHostContextChange(nextContext);
    } catch (error) {
      propsRef.current.onError?.({
        code: 'HOST_CONTEXT_SYNC_FAILED',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, [theme, colorScheme, frameProps.customStylesBundle, initialized]);

  // Deliver tool-input / tool-input-partial / tool-result / tool-cancelled once initialized.
  // Freshly initialized bridges (including remounts) ALWAYS receive the latest `toolInput`;
  // active bridges suppress redundant identical or guest-originated echo updates.
  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !initialized || frameProps.toolInput === undefined) return;
    const nextJson = serializeToolInput(frameProps.toolInput);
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
    void bridge.sendToolInput({ arguments: { ...frameProps.toolInput } });
  }, [frameProps.toolInput, initialized]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !initialized || frameProps.toolInputPartial === undefined) return;
    void bridge.sendToolInputPartial({ arguments: { ...frameProps.toolInputPartial } });
  }, [frameProps.toolInputPartial, initialized]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !initialized || frameProps.toolResult === undefined) return;
    void bridge.sendToolResult(toSdkToolResult(frameProps.toolResult));
  }, [frameProps.toolResult, initialized]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge || !initialized || frameProps.toolCancelled === undefined) return;
    void bridge.sendToolCancelled({ reason: frameProps.toolCancelled.reason });
  }, [frameProps.toolCancelled, initialized]);

  // Mount & wire AppBridge + OriginCheckedPostMessageTransport whenever sandbox key or HTML changes.
  useEffect(() => {
    lastSentToolInputJsonRef.current = undefined;
    if (!computed.ok) {
      setStatus('blocked');
      propsRef.current.onError?.({ code: 'INVALID_SANDBOX_PROXY_URL', message: computed.reason });
      return;
    }
    if (frameProps.resourceHtml === undefined) {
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
      initialHostContext = buildMcpUiHostContext(
        propsRef.current.theme ?? 'studio-utility',
        propsRef.current.colorScheme ?? 'light',
        propsRef.current.customStylesBundle,
      );
    } catch (error) {
      setStatus('error');
      propsRef.current.onError?.({
        code: 'INVALID_HOST_STYLES',
        message: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    const hostOrigin = resolveCurrentHostOrigin(propsRef.current.hostOrigin);
    const disallowedOrigins = [
      ...(propsRef.current.disallowedCspOrigins ?? []),
      computed.origin,
      ...(hostOrigin ? [hostOrigin] : []),
    ];
    const sanitizedCsp = sanitizeMcpUiCsp(propsRef.current.csp, { disallowedOrigins });
    const normalizedPermissions = normalizeMcpUiPermissions(propsRef.current.permissions);

    const bridge = new AppBridge(
      null,
      propsRef.current.hostInfo ?? { name: 'netscript-fresh-ui', version: '0.0.10' },
      {
        openLinks: propsRef.current.onOpenLink ? {} : undefined,
        serverTools: propsRef.current.onCallTool ? {} : undefined,
        serverResources: propsRef.current.onReadResource || propsRef.current.onListResources
          ? {}
          : undefined,
        downloadFile: propsRef.current.onDownloadFile ? {} : undefined,
        message: propsRef.current.onMessage ? { text: {} } : undefined,
        updateModelContext: propsRef.current.onUpdateModelContext ? { text: {} } : undefined,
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
      if (disposed) return;
      scheduleResize({ width: params.width, height: params.height });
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
      if (!propsRef.current.onRequestDisplayMode) return { mode: 'inline' };
      return { mode: await propsRef.current.onRequestDisplayMode(requestedMode) };
    };

    const transport = new OriginCheckedPostMessageTransport({
      sandboxOrigin: computed.origin,
      targetWindow: contentWindow,
      maxOutstandingRequests: propsRef.current.maxOutstandingRequests ??
        MCP_APP_DEFAULT_MAX_OUTSTANDING_REQUESTS,
      onRejectedMessage: (rejection) => {
        propsRef.current.onError?.({ code: rejection.code, message: rejection.message });
      },
    });

    void bridge.connect(transport).catch((error: unknown) => {
      if (disposed) return;
      setStatus('error');
      propsRef.current.onError?.({
        code: 'BRIDGE_CONNECT_FAILED',
        message: error instanceof Error ? error.message : String(error),
      });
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
  }, [computed.ok ? computed.attributes.key : 'invalid', frameProps.resourceHtml, linkPolicy]);

  const fallbackNode = frameProps.fallback as ComponentChildren;

  if (!computed.ok) {
    return h(
      'div',
      {
        role: 'alert',
        class: rootClass,
        'data-mcp-app-state': 'blocked',
        'data-mcp-app-error': 'INVALID_SANDBOX_PROXY_URL',
      },
      fallbackNode ?? `MCP App blocked: ${computed.reason}`,
    );
  }

  if (frameProps.resourceHtml === undefined) {
    return h(
      'div',
      {
        role: 'status',
        class: rootClass,
        'data-mcp-app-state': 'waiting-resource',
      },
      fallbackNode ?? 'Loading MCP App resource…',
    );
  }

  // Always create the iframe via `h('iframe', { key })` rather than JSX so Fresh's precompile
  // JSX transform never strips `key`, guaranteeing clean AppBridge recreation on proxy changes.
  const iframe = h('iframe', {
    key: computed.attributes.key,
    ref: iframeRef,
    class: 'ns-mcp-app-frame__iframe',
    'data-part': 'frame',
    'data-mcp-app-origin': computed.origin,
    src: computed.attributes.src,
    title: computed.attributes.title,
    sandbox: computed.attributes.sandbox,
    allow: computed.attributes.allow,
    referrerpolicy: computed.attributes.referrerpolicy,
    style: { width: '100%', height: `${height}px`, border: '0' },
  });

  return h(
    'div',
    {
      class: rootClass,
      'data-part': 'root',
      'data-mcp-app-state': status,
      'data-mcp-app-theme': theme,
      'data-mcp-app-scheme': colorScheme,
    },
    iframe,
  );
}

/**
 * Hardened two-origin MCP Apps Preact host wrapping `@modelcontextprotocol/ext-apps@2.0.4/app-bridge`.
 *
 * @param props Sandbox proxy URL, resource HTML, theme/scheme, policy hooks, and tool data.
 * @returns SSR-safe and hydration-safe Preact VNode.
 */
export function McpAppFrame(props: McpAppFrameProps): A2uiRenderNode {
  return h(McpAppFrameInternal, props);
}

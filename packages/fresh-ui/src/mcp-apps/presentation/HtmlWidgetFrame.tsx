/**
 * `<HtmlWidgetFrame>` — Tier 3 strictly opt-in static HTML/SVG widget frame.
 *
 * - **Disabled by default** (`allowUntrustedHtmlWidgets` defaults to `false`; renders an inert
 *   notice and mounts ZERO `<iframe>`).
 * - When explicitly opted in: enforces 32 KiB UTF-8 byte cap, zero-network guest CSP,
 *   opaque-origin `sandbox="allow-scripts"` (NEVER `allow-same-origin`), `referrerpolicy="no-referrer"`,
 *   `h('iframe', { key })`, and mount-scoped clamped height messaging.
 *
 * @module
 */

import { type ComponentChildren, h } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { clampWidgetDimensions, createDimensionThrottle } from '@netscript/ai/mcp-apps';
import type { A2uiRenderNode } from '../../a2ui/domain/registry-types.ts';
import { buildHtmlWidgetSrcdoc } from '../domain/html-widget-srcdoc.ts';
import { HTML_WIDGET_DEFAULT_MAX_BYTES, type HtmlWidgetFrameProps } from '../domain/types.ts';

let widgetMountCounter = 0;

function nextWidgetMountId(): string {
  widgetMountCounter += 1;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ns-html-widget-${widgetMountCounter}`;
}

/**
 * Strictly opt-in Tier 3 static HTML/SVG isolated widget host.
 *
 * @param props Widget HTML, explicit `allowUntrustedHtmlWidgets` opt-in, optional `guestTokensCss`.
 * @returns Preact VNode (renders an inert notice with zero `<iframe>` unless explicitly opted in).
 */
export function HtmlWidgetFrame(props: HtmlWidgetFrameProps): A2uiRenderNode {
  const rootClass = props.class ? `ns-html-widget-frame ${props.class}` : 'ns-html-widget-frame';
  const colorScheme = props.colorScheme ?? 'light';
  const initialHeight = props.initialHeight !== undefined && Number.isFinite(props.initialHeight)
    ? clampWidgetDimensions({ height: props.initialHeight }).height ?? 240
    : 240;

  const [height, setHeight] = useState<number>(initialHeight);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const mountId = useMemo(() => nextWidgetMountId(), []);

  const built = useMemo(() => {
    if (props.allowUntrustedHtmlWidgets !== true) return undefined;
    return buildHtmlWidgetSrcdoc({
      html: props.html,
      mountId,
      guestTokensCss: props.guestTokensCss,
      colorScheme,
      maxBytes: props.maxBytes ?? HTML_WIDGET_DEFAULT_MAX_BYTES,
    });
  }, [
    props.allowUntrustedHtmlWidgets,
    props.html,
    props.guestTokensCss,
    colorScheme,
    props.maxBytes,
    mountId,
  ]);

  useEffect(() => {
    if (
      props.allowUntrustedHtmlWidgets !== true || !built?.ok ||
      typeof globalThis.addEventListener !== 'function'
    ) {
      return;
    }
    const throttle = createDimensionThrottle();
    let pendingResizeTimer: ReturnType<typeof setTimeout> | undefined;
    const listener = (event: MessageEvent): void => {
      const iframe = iframeRef.current;
      if (!iframe || event.source !== iframe.contentWindow || event.origin !== 'null') {
        return;
      }
      const data = event.data;
      if (
        typeof data !== 'object' ||
        data === null ||
        Array.isArray(data) ||
        (data as Record<string, unknown>).type !== 'netscript.html-widget.size' ||
        (data as Record<string, unknown>).mountId !== mountId
      ) {
        return;
      }
      const rawHeight = (data as Record<string, unknown>).height;
      if (typeof rawHeight === 'number' && Number.isFinite(rawHeight)) {
        const immediate = throttle.accept({ height: rawHeight });
        if (immediate?.height !== undefined) {
          if (pendingResizeTimer !== undefined) {
            clearTimeout(pendingResizeTimer);
            pendingResizeTimer = undefined;
          }
          setHeight(immediate.height);
        } else {
          const waitMs = throttle.remainingMs();
          if (waitMs !== null && pendingResizeTimer === undefined) {
            pendingResizeTimer = setTimeout(() => {
              pendingResizeTimer = undefined;
              const flushed = throttle.flush();
              if (flushed?.height !== undefined) setHeight(flushed.height);
            }, Math.max(1, waitMs));
          }
        }
      }
    };
    globalThis.addEventListener('message', listener);
    return () => {
      globalThis.removeEventListener('message', listener);
      if (pendingResizeTimer !== undefined) {
        clearTimeout(pendingResizeTimer);
        pendingResizeTimer = undefined;
      }
    };
  }, [props.allowUntrustedHtmlWidgets, built?.ok, mountId]);

  const fallbackNode = props.fallback as ComponentChildren;

  if (props.allowUntrustedHtmlWidgets !== true) {
    return h(
      'div',
      {
        role: 'status',
        class: rootClass,
        'data-html-widget-state': 'disabled',
      },
      fallbackNode ??
        'Untrusted HTML widgets are disabled by default (set allowUntrustedHtmlWidgets to opt in).',
    );
  }

  if (!built || !built.ok) {
    return h(
      'div',
      {
        role: 'alert',
        class: rootClass,
        'data-html-widget-state': 'rejected',
      },
      fallbackNode ?? (built ? built.reason : 'HTML widget rejected.'),
    );
  }

  const iframe = h('iframe', {
    key: `${mountId}:${colorScheme}`,
    ref: iframeRef,
    class: 'ns-html-widget-frame__iframe',
    'data-part': 'frame',
    title: props.title ?? 'HTML widget',
    sandbox: 'allow-scripts',
    referrerpolicy: 'no-referrer',
    srcdoc: built.srcdoc,
    style: { width: '100%', height: `${height}px`, border: '0' },
  });

  return h(
    'div',
    {
      class: rootClass,
      'data-part': 'root',
      'data-html-widget-state': 'active',
      'data-html-widget-bytes': String(built.bytes),
    },
    iframe,
  );
}

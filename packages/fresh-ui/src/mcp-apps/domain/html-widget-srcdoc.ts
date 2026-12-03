/**
 * Tier 3 opt-in `<HtmlWidgetFrame>` zero-network `srcdoc` builder (32 KiB cap + mount-scoped resize).
 *
 * @module
 */

import { HTML_WIDGET_DEFAULT_MAX_BYTES } from './types.ts';

/** Zero-network Content-Security-Policy meta value enforced inside Tier 3 `<HtmlWidgetFrame>`. */
export const HTML_WIDGET_ZERO_NETWORK_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'";

/** Result of {@link buildHtmlWidgetSrcdoc}. */
export type HtmlWidgetSrcdocResult =
  | { readonly ok: true; readonly srcdoc: string; readonly bytes: number }
  | { readonly ok: false; readonly reason: string };

/**
 * Build a zero-network, opaque-origin `srcdoc` document for Tier 3 opt-in `<HtmlWidgetFrame>`,
 * enforcing the 32 KiB UTF-8 byte cap, injecting `guest-tokens.css`, and attaching a mount-scoped
 * `ResizeObserver` height reporter.
 */
export function buildHtmlWidgetSrcdoc(options: {
  readonly html: string;
  readonly mountId: string;
  readonly guestTokensCss?: string;
  readonly colorScheme?: 'light' | 'dark';
  readonly maxBytes?: number;
}): HtmlWidgetSrcdocResult {
  const maxBytes = options.maxBytes !== undefined && Number.isFinite(options.maxBytes) &&
      options.maxBytes > 0
    ? Math.floor(options.maxBytes)
    : HTML_WIDGET_DEFAULT_MAX_BYTES;

  const bytes = new TextEncoder().encode(options.html).byteLength;
  if (bytes > maxBytes) {
    return {
      ok: false,
      reason:
        `HTML widget payload (${bytes} bytes) exceeds maximum allowed size (${maxBytes} bytes).`,
    };
  }

  const scheme = options.colorScheme === 'dark' ? 'dark' : 'light';
  const safeCss = (options.guestTokensCss ?? '').replace(/<\/style/gi, '<\\/style');
  const mountIdJson = JSON.stringify(options.mountId).replace(/</g, '\\u003c');
  const resizeScript =
    `<script>(function(){var id=${mountIdJson};function send(){var h=Math.ceil(Math.max(document.documentElement.scrollHeight,document.body?document.body.scrollHeight:0));parent.postMessage({type:"netscript.html-widget.size",mountId:id,height:h},"*");}if(typeof ResizeObserver==="function"){new ResizeObserver(send).observe(document.documentElement);}addEventListener("load",send);send();})();</script>`;

  const srcdoc =
    `<!DOCTYPE html><html lang="en" data-scheme="${scheme}" data-theme="${scheme}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${HTML_WIDGET_ZERO_NETWORK_CSP}">${
      safeCss ? `<style>${safeCss}</style>` : ''
    }</head><body>${options.html}${resizeScript}</body></html>`;

  return { ok: true, srcdoc, bytes };
}

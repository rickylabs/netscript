/**
 * Standalone HTML asset module for the authorized interactive MCP App Notification & Push
 * Inspector (`ui://netscript-notifications/inspector`).
 *
 * Zero external CDN dependencies, zero unredacted secrets, strict CSP compatible.
 *
 * @module
 */

/** Complete HTML document served to MCP App hosts for operator inspection workflows. */
const inspectorHtml: string = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>NetScript Notification &amp; Push Inspector</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; padding: 16px; background: Canvas; color: CanvasText; line-height: 1.5; }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid color-mix(in srgb, CanvasText 14%, transparent); padding-bottom: 12px; margin-bottom: 16px; }
    h1 { margin: 0; font-size: 1rem; font-weight: 600; }
    .badge { font-size: 0.75rem; padding: 2px 8px; border-radius: 999px; border: 1px solid color-mix(in srgb, CanvasText 20%, transparent); }
    .tabs { display: flex; gap: 8px; margin-bottom: 16px; }
    .tabs button { padding: 6px 12px; border-radius: 6px; border: 1px solid color-mix(in srgb, CanvasText 20%, transparent); background: transparent; color: inherit; cursor: pointer; }
    .tabs button[aria-selected="true"] { font-weight: 600; background: color-mix(in srgb, CanvasText 10%, transparent); }
    section[hidden] { display: none; }
    table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
    th, td { text-align: left; padding: 8px; border-bottom: 1px solid color-mix(in srgb, CanvasText 12%, transparent); }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.8125rem; }
    form { display: grid; gap: 12px; max-width: 480px; }
    label { display: grid; gap: 4px; font-size: 0.875rem; }
    input, select { padding: 6px 8px; border-radius: 6px; border: 1px solid color-mix(in srgb, CanvasText 25%, transparent); background: Canvas; color: CanvasText; }
    .notice { font-size: 0.8125rem; opacity: 0.8; margin-top: 8px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>NetScript Notification &amp; Push Inspector</h1>
      <div class="notice"><code>ui://netscript-notifications/inspector</code> · Redacted operator view</div>
    </div>
    <span class="badge" id="host-status">Host-mediated RPC</span>
  </header>

  <nav class="tabs" role="tablist" aria-label="Inspector sections">
    <button type="button" role="tab" aria-selected="true" data-panel="ledger">Delivery Ledger</button>
    <button type="button" role="tab" aria-selected="false" data-panel="simulator">DST Window Simulator</button>
    <button type="button" role="tab" aria-selected="false" data-panel="test-send">Send Test Push</button>
  </nav>

  <section id="panel-ledger" role="tabpanel">
    <p class="notice">Shows redacted delivery attempts only. Raw subscription URLs, p256dh/auth keys, FCM tokens, and PII are never exposed.</p>
    <table>
      <thead>
        <tr><th>Delivery</th><th>Channel</th><th>Provider</th><th>Outcome</th><th>HTTP</th><th>TTL</th></tr>
      </thead>
      <tbody id="ledger-rows">
        <tr><td colspan="6">Connect to host procedure <code>notifications:operatorListLedger</code> to inspect attempts.</td></tr>
      </tbody>
    </table>
  </section>

  <section id="panel-simulator" role="tabpanel" hidden>
    <form id="sim-form">
      <label>IANA Time Zone <input name="timeZone" value="Europe/Zurich" required /></label>
      <label>Evaluation Instant (ISO-8601) <input name="atIso" value="2026-03-29T01:30:00Z" required /></label>
      <label>TTL Seconds <input name="ttlSeconds" type="number" min="1" value="3600" required /></label>
      <button type="submit">Simulate Delivery Window</button>
    </form>
    <pre id="sim-output" class="notice"></pre>
  </section>

  <section id="panel-test-send" role="tabpanel" hidden>
    <form id="test-form">
      <label>Target Binding ID <input name="bindingId" placeholder="bnd_..." required /></label>
      <button type="submit">Request Host Confirmation &amp; Send Test</button>
    </form>
    <pre id="test-output" class="notice"></pre>
  </section>
</body>
</html>
`;

export default inspectorHtml;

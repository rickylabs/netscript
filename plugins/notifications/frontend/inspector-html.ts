/**
 * Standalone HTML asset module for the authorized interactive MCP App Notification & Push
 * Inspector (`ui://netscript-notifications/inspector`).
 *
 * Binds all advertised workflows (`notifications:operatorListLedger`,
 * `notifications:operatorSimulateWindow`, `notifications:operatorSendTest`) to the host-authorized
 * `window.parent.postMessage` JSON-RPC bridge with zero external CDN dependencies, zero unredacted
 * secrets, explicit live-send confirmation, and strict CSP compatibility (`S-M3`).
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
    code, .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.8125rem; }
    form { display: grid; gap: 12px; max-width: 520px; margin-bottom: 12px; }
    .filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; margin-bottom: 12px; }
    label { display: grid; gap: 4px; font-size: 0.875rem; }
    input, select { padding: 6px 8px; border-radius: 6px; border: 1px solid color-mix(in srgb, CanvasText 25%, transparent); background: Canvas; color: CanvasText; }
    button[type="submit"], button.action { padding: 7px 14px; border-radius: 6px; border: 1px solid color-mix(in srgb, CanvasText 25%, transparent); background: color-mix(in srgb, CanvasText 8%, transparent); color: inherit; cursor: pointer; font-weight: 500; }
    .notice { font-size: 0.8125rem; opacity: 0.85; margin-top: 8px; }
    .checkbox-row { display: flex; align-items: center; gap: 8px; }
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
    <form id="ledger-filter-form" class="filters">
      <label>Channel
        <select name="channel">
          <option value="">All</option>
          <option value="in_app">In-app</option>
          <option value="push">Push</option>
        </select>
      </label>
      <label>Provider
        <input name="provider" placeholder="webpush / fcm" />
      </label>
      <label>Outcome
        <input name="outcomeStatus" placeholder="accepted / deferred / suppressed" />
      </label>
      <button type="submit">Refresh Ledger</button>
    </form>
    <table>
      <thead>
        <tr><th>Delivery</th><th>Channel</th><th>Provider</th><th>Outcome</th><th>HTTP</th><th>TTL</th></tr>
      </thead>
      <tbody id="ledger-rows">
        <tr><td colspan="6">Loading redacted ledger via <code>notifications:operatorListLedger</code>...</td></tr>
      </tbody>
    </table>
  </section>

  <section id="panel-simulator" role="tabpanel" hidden>
    <form id="sim-form">
      <label>IANA Time Zone <input name="timeZone" value="America/New_York" required /></label>
      <label>Evaluation Instant (ISO-8601) <input name="atIso" value="2027-11-07T05:00:00Z" required /></label>
      <label>TTL Seconds <input name="ttlSeconds" type="number" min="1" value="3600" required /></label>
      <label>Transit Skew Allowance Seconds <input name="transitSkewAllowanceSeconds" type="number" min="0" value="0" /></label>
      <button type="submit">Simulate Delivery Window</button>
    </form>
    <pre id="sim-output" class="notice"></pre>
  </section>

  <section id="panel-test-send" role="tabpanel" hidden>
    <form id="test-form">
      <label>Target Binding ID <input name="bindingId" placeholder="bnd_..." required /></label>
      <label class="checkbox-row">
        <input type="checkbox" name="dryRun" /> Dry-run only (do not transmit to relay)
      </label>
      <label class="checkbox-row">
        <input type="checkbox" name="confirmed" /> I confirm sending a live lock-screen test push (audited to ledger)
      </label>
      <button type="submit">Invoke Host-Authorized Test Push</button>
    </form>
    <pre id="test-output" class="notice"></pre>
  </section>

  <script>
    (() => {
      const pending = new Map();
      let seq = 0;
      let initialized = false;
      const statusBadge = document.getElementById('host-status');

      window.addEventListener('message', (event) => {
        const msg = event.data;
        if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        if (msg.error) {
          if (statusBadge) statusBadge.textContent = 'Host denied';
          entry.reject(new Error(msg.error.message || 'Host denied tool call'));
        } else {
          if (statusBadge) statusBadge.textContent = 'Host authorized';
          entry.resolve(msg.result);
        }
      });

      function sendMcpRequest(method, params) {
        return new Promise((resolve, reject) => {
          const id = 'ns-insp-' + (++seq);
          const timer = setTimeout(() => {
            pending.delete(id);
            if (statusBadge) statusBadge.textContent = 'Disconnected';
            reject(new Error('MCP Apps host bridge timed out for ' + method));
          }, 15000);
          pending.set(id, {
            resolve: (val) => { clearTimeout(timer); resolve(val); },
            reject: (err) => { clearTimeout(timer); reject(err); },
          });
          window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
        });
      }

      async function ensureInitialized() {
        if (initialized) return;
        await sendMcpRequest('ui/initialize', {
          protocolVersion: '2026-01-26',
          appInfo: { name: 'netscript-notifications-inspector', version: '0.0.11' },
          appCapabilities: {},
        });
        window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }, '*');
        initialized = true;
      }

      function decodeMcpToolResult(result) {
        if (result && result.isError) {
          const msg = result.content && result.content[0] && result.content[0].text
            ? result.content[0].text
            : 'Host tool call rejected';
          throw new Error(msg);
        }
        if (result && result.structuredContent !== undefined) return result.structuredContent;
        const text = result && result.content && result.content[0] && result.content[0].text;
        if (typeof text === 'string') {
          try { return JSON.parse(text); } catch { return { text }; }
        }
        return result;
      }

      // Item 15: Invoke procedures through the shipped MCP Apps AppBridge tools/call method!
      async function invokeHostProcedure(procedure, input) {
        await ensureInitialized();
        const raw = await sendMcpRequest('tools/call', { name: procedure, arguments: input });
        return decodeMcpToolResult(raw);
      }

      document.querySelectorAll('.tabs button[data-panel]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = btn.getAttribute('data-panel');
          document.querySelectorAll('.tabs button[data-panel]').forEach((b) => {
            b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
          });
          document.querySelectorAll('section[role="tabpanel"]').forEach((sec) => {
            sec.hidden = sec.id !== 'panel-' + target;
          });
        });
      });

      function renderLedgerRows(entries) {
        const tbody = document.getElementById('ledger-rows');
        if (!tbody) return;
        tbody.textContent = '';
        if (!entries || entries.length === 0) {
          const tr = document.createElement('tr');
          const td = document.createElement('td');
          td.colSpan = 6;
          td.textContent = 'No redacted delivery attempts matched the current filters.';
          tr.appendChild(td);
          tbody.appendChild(tr);
          return;
        }
        for (const e of entries) {
          const tr = document.createElement('tr');
          const cols = [
            e.deliveryId || '',
            e.channel || '',
            e.provider || 'inbox',
            e.outcomeStatus || '',
            e.httpStatus !== undefined ? String(e.httpStatus) : '-',
            e.ttlSeconds !== undefined ? String(e.ttlSeconds) + 's' : '-',
          ];
          cols.forEach((val, idx) => {
            const td = document.createElement('td');
            if (idx === 0 || idx === 2) td.className = 'mono';
            td.textContent = val;
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        }
      }

      const ledgerForm = document.getElementById('ledger-filter-form');
      if (ledgerForm) {
        ledgerForm.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const fd = new FormData(ledgerForm);
          const input = { limit: 50 };
          const channel = String(fd.get('channel') || '').trim();
          const provider = String(fd.get('provider') || '').trim();
          const outcomeStatus = String(fd.get('outcomeStatus') || '').trim();
          if (channel) input.channel = channel;
          if (provider) input.provider = provider;
          if (outcomeStatus) input.outcomeStatus = outcomeStatus;
          try {
            const res = await invokeHostProcedure('notifications:operatorListLedger', input);
            renderLedgerRows(res && res.entries ? res.entries : []);
          } catch (err) {
            renderLedgerRows([]);
            const tbody = document.getElementById('ledger-rows');
            if (tbody && tbody.firstChild && tbody.firstChild.firstChild) {
              tbody.firstChild.firstChild.textContent = err instanceof Error ? err.message : 'Unable to load ledger';
            }
          }
        });
      }

      const simForm = document.getElementById('sim-form');
      const simOutput = document.getElementById('sim-output');
      if (simForm && simOutput) {
        simForm.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const fd = new FormData(simForm);
          const input = {
            timeZone: String(fd.get('timeZone') || '').trim(),
            atIso: String(fd.get('atIso') || '').trim(),
            ttlSeconds: Number(fd.get('ttlSeconds') || 3600),
            transitSkewAllowanceSeconds: Number(fd.get('transitSkewAllowanceSeconds') || 0),
          };
          try {
            const res = await invokeHostProcedure('notifications:operatorSimulateWindow', input);
            simOutput.textContent = JSON.stringify(res, null, 2);
          } catch (err) {
            simOutput.textContent = err instanceof Error ? err.message : 'Simulation failed';
          }
        });
      }

      const testForm = document.getElementById('test-form');
      const testOutput = document.getElementById('test-output');
      if (testForm && testOutput) {
        testForm.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const fd = new FormData(testForm);
          const dryRun = fd.get('dryRun') === 'on';
          const confirmed = fd.get('confirmed') === 'on';
          if (!dryRun && !confirmed) {
            testOutput.textContent = 'Confirm the live lock-screen audit checkbox or select Dry-run.';
            return;
          }
          const input = {
            bindingId: String(fd.get('bindingId') || '').trim(),
            dryRun,
            confirmed,
            idempotencyKey: 'insp-' + Date.now(),
          };
          try {
            const res = await invokeHostProcedure('notifications:operatorSendTest', input);
            testOutput.textContent = JSON.stringify(res, null, 2);
          } catch (err) {
            testOutput.textContent = err instanceof Error ? err.message : 'Test send failed';
          }
        });
      }
    })();
  </script>
</body>
</html>
`;

export default inspectorHtml;

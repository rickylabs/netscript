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

import { PLUGIN_PACKAGE_VERSION } from '../src/package-metadata.generated.ts';

/** Complete HTML document served to MCP App hosts for operator inspection workflows. */
const inspectorHtml: string = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>NetScript Notification &amp; Push Inspector</title>
  <style>
    :root { color-scheme: light dark;
      --surface: var(--color-background-primary, Canvas);
      --ink: var(--color-text-primary, CanvasText);
      --line: var(--color-border-secondary, color-mix(in srgb, CanvasText 18%, transparent));
      --muted: var(--color-background-secondary, color-mix(in srgb, CanvasText 6%, Canvas));
      --ok: var(--color-text-success, light-dark(#225833, #a1eab2));
      --warn: var(--color-text-warning, light-dark(#765009, #f9d882));
      --fail: var(--color-text-danger, light-dark(#942636, #ffc5cc));
      font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; padding: clamp(12px, 3vw, 40px); background: var(--surface); color: var(--ink); line-height: 1.5; }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--line); padding-bottom: 12px; margin-bottom: 16px; }
    h1 { margin: 0; font-size: clamp(1.25rem, 3vw, 2rem); letter-spacing: -.035em; font-weight: 600; }
    .badge { font-size: 0.75rem; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--line); }
    header, .tabs { flex-wrap: wrap; }
    .table-scroll { overflow: auto; }
    th { background: var(--muted); font-weight: 500; }
    td, th { white-space: nowrap; }
    td[data-tone], .badge { font: .8rem ui-monospace, monospace; }
    [data-tone="ok"] { color: var(--ok); }
    [data-tone="warn"] { color: var(--warn); }
    [data-tone="fail"] { color: var(--fail); }
    button, input:not([type="checkbox"]), select { min-height: 44px; }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; }
    .tabs { display: flex; gap: 8px; margin-bottom: 16px; }
    .tabs button { padding: 6px 12px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: inherit; cursor: pointer; }
    .tabs button[aria-selected="true"] { font-weight: 600; border-color: currentColor; }
    section[hidden] { display: none; }
    table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
    th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--line); }
    code, .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.8125rem; }
    form { display: grid; gap: 12px; max-width: 520px; margin-bottom: 12px; }
    .filters { display: flex; flex-wrap: wrap; max-width: none; gap: 8px; align-items: end; }
    label { display: grid; gap: 4px; font-size: 0.875rem; }
    input, select { padding: 6px 8px; border-radius: 6px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
    button.action { padding: 7px 14px; border-radius: 6px; border: 1px solid var(--line); background: var(--ink); color: var(--surface); cursor: pointer; font-weight: 500; }
    .notice { font-size: 0.8125rem; opacity: 0.85; margin-top: 8px; }
    .checkbox-row { display: flex; align-items: center; gap: 8px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Notification inspector</h1>
      <div class="notice"><code>ui://netscript-notifications/inspector</code> · Redacted operator view</div>
    </div>
    <span class="badge" role="status" id="host-status">Host-mediated RPC</span>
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
        <input name="provider" placeholder="All providers" />
      </label>
      <label>Outcome
        <input name="outcomeStatus" placeholder="All outcomes" />
      </label>
      <button type="button" class="action">Refresh Ledger</button>
    </form>
    <div class="table-scroll" tabindex="0" role="region" aria-label="Delivery ledger"><table>
      <thead>
        <tr><th>Delivery</th><th>Channel</th><th class="mono">Provider</th><th>Relay origin</th><th>HTTP</th><th>Outcome</th><th>TTL</th><th>Trace</th></tr>
      </thead>
      <tbody id="ledger-rows">
        <tr><td colspan="8">Loading redacted ledger via <code>notifications:operatorListLedger</code>...</td></tr>
      </tbody>
    </table></div>
  </section>

  <section id="panel-simulator" role="tabpanel" hidden>
    <form id="sim-form">
      <label>IANA Time Zone <input name="timeZone" value="America/New_York" required /></label>
      <label>Evaluation Instant (ISO-8601) <input name="atIso" value="2027-11-07T05:00:00Z" required /></label>
      <label>TTL Seconds <input name="ttlSeconds" type="number" min="1" value="3600" required /></label>
      <label>Transit Skew Allowance Seconds <input name="transitSkewAllowanceSeconds" type="number" min="0" value="0" /></label>
      <button type="button" class="action">Simulate Delivery Window</button>
    </form>
    <pre id="sim-output" role="status" class="notice"></pre>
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
      <button type="button" class="action">Invoke Host-Authorized Test Push</button>
    </form>
    <pre id="test-output" role="status" class="notice"></pre>
  </section>

  <script>
    (() => {
      const pending = new Map();
      let seq = 0;
      let initialization;
      const statusBadge = document.getElementById('host-status');

      // Only apply the named colors consumed here. Never load arbitrary host CSS or fonts.
      function applyContext(context) {
        const style = document.documentElement.style;
        if (['dark', 'light'].includes(context?.theme)) style.colorScheme = context.theme;
        const colors = context?.styles?.variables;
        for (const name of ['background-primary', 'background-secondary', 'text-primary',
          'border-secondary', 'text-success', 'text-warning', 'text-danger']) {
          const key = '--color-' + name;
          const value = colors?.[key];
          if (typeof value === 'string' && CSS.supports('color', value)) style.setProperty(key, value);
        }
      }

      window.addEventListener('message', (event) => {
        if (event.source !== window.parent || window.parent === window) return;
        const msg = event.data;
        if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;
        if (msg.method === 'ui/notifications/host-context-changed') {
          applyContext(msg.params);
          return;
        }
        const entry = pending.get(msg.id);
        if (!entry || msg.method || (!msg.error && !('result' in msg))) return;
        pending.delete(msg.id);
        if (msg.error) {
          if (statusBadge) statusBadge.textContent = 'Host denied';
          entry.reject(new Error('Host denied tool call'));
        } else {
          if (statusBadge) statusBadge.textContent = 'Host connected';
          entry.resolve(msg.result);
        }
      });

      function sendMcpRequest(method, params) {
        return new Promise((resolve, reject) => {
          if (window.parent === window) { reject(new Error('Open in an authorized MCP Apps host.')); return; }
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

      async function initialize() {
        const result = await sendMcpRequest('ui/initialize', {
          protocolVersion: '2026-01-26',
          appInfo: { name: 'netscript-notifications-inspector', version: '${PLUGIN_PACKAGE_VERSION}' },
          appCapabilities: {},
        });
        if (result?.protocolVersion !== '2026-01-26') {
          statusBadge.textContent = 'Incompatible host';
          throw new Error('This host uses an incompatible MCP Apps version.');
        }
        applyContext(result.hostContext);
        window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }, '*');
      }

      function decodeMcpToolResult(result) {
        if (result && result.isError) {
          statusBadge.textContent = 'Host denied';
          throw new Error('The host rejected this request.');
        }
        if (result && result.structuredContent !== undefined) return result.structuredContent;
        const text = result && result.content && result.content[0] && result.content[0].text;
        if (typeof text === 'string') {
          try { return JSON.parse(text); } catch { return { text }; }
        }
        return result;
      }

      async function invokeHostProcedure(procedure, input) {
        initialization ??= initialize().catch(error => { initialization = undefined; throw error; });
        await initialization;
        const raw = await sendMcpRequest('tools/call', { name: procedure, arguments: input });
        const result = decodeMcpToolResult(raw);
        statusBadge.textContent = 'Host authorized';
        return result;
      }

      const tabs = [...document.querySelectorAll('.tabs button[data-panel]')];
      tabs.forEach((btn, index) => {
        btn.tabIndex = index === 0 ? 0 : -1;
        btn.id = 'tab-' + btn.dataset.panel;
        btn.setAttribute('aria-controls', 'panel-' + btn.dataset.panel);
        document.getElementById('panel-' + btn.dataset.panel).setAttribute('aria-labelledby', btn.id);
        btn.addEventListener('keydown', event => {
          const target = { ArrowLeft: (index + tabs.length - 1) % tabs.length,
            ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
          if (typeof target !== 'number') return;
          event.preventDefault();
          tabs[target].focus();
          tabs[target].click();
        });
        btn.addEventListener('click', () => {
          const target = btn.getAttribute('data-panel');
          document.querySelectorAll('.tabs button[data-panel]').forEach((b) => {
            b.tabIndex = b === btn ? 0 : -1;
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
          td.colSpan = 8;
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
            e.provider || '—',
            e.relayOrigin || '-',
            e.httpStatus !== undefined ? String(e.httpStatus) : '-',
            e.outcomeStatus || '',
            e.ttlSeconds !== undefined ? String(e.ttlSeconds) + 's' : '-',
            e.traceId || '-',
          ];
          cols.forEach((val, idx) => {
            const td = document.createElement('td');
            if ([0, 2, 4, 6, 7].includes(idx)) td.className = 'mono';
            if (idx === 5) td.dataset.tone = val === 'accepted' ? 'ok'
              : ['suppressed', 'rate_limited', 'probation'].includes(val) ? 'warn' : 'fail';
            td.textContent = val;
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        }
      }

      // The opaque MCP Apps guest permits scripts only. No form navigation or allow-forms.
      function bindAction(form, work) {
        const button = form.querySelector('button.action');
        const run = () => {
          if (!button.disabled && form.reportValidity()) void work();
        };
        button.addEventListener('click', run);
        form.addEventListener('keydown', event => {
          if (event.key !== 'Enter' || event.target.type !== 'text' && event.target.type !== 'number') return;
          event.preventDefault();
          run();
        });
        return run;
      }

      const ledgerForm = document.getElementById('ledger-filter-form');
      if (ledgerForm) {
        const loadLedger = bindAction(ledgerForm, async () => {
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
        loadLedger();
      }

      function receipt(result, fields) {
        return fields.filter(key => ['string', 'number'].includes(typeof result?.[key]))
          .map(key => key + '  ' + result[key]).join('\\n') || 'No result available.';
      }

      const simForm = document.getElementById('sim-form');
      const simOutput = document.getElementById('sim-output');
      if (simForm && simOutput) {
        bindAction(simForm, async () => {
          const fd = new FormData(simForm);
          const input = {
            timeZone: String(fd.get('timeZone') || '').trim(),
            atIso: String(fd.get('atIso') || '').trim(),
            ttlSeconds: Number(fd.get('ttlSeconds') || 3600),
            transitSkewAllowanceSeconds: Number(fd.get('transitSkewAllowanceSeconds') || 0),
          };
          try {
            const res = await invokeHostProcedure('notifications:operatorSimulateWindow', input);
            simOutput.textContent = receipt(res, ['state', 'windowEndIso', 'nextOpenAtIso', 'clampedTtlSeconds', 'reason']);
          } catch (err) {
            simOutput.textContent = err instanceof Error ? err.message : 'Simulation failed';
          }
        });
      }

      const testForm = document.getElementById('test-form');
      const testOutput = document.getElementById('test-output');
      if (testForm && testOutput) {
        let attempt;
        const send = testForm.querySelector('button.action');
        bindAction(testForm, async () => {
          if (send.disabled) return;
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
          };
          const signature = JSON.stringify(input);
          if (attempt?.signature !== signature) attempt = { signature, key: crypto.randomUUID() };
          input.idempotencyKey = attempt.key;
          send.disabled = true;
          try {
            const res = await invokeHostProcedure('notifications:operatorSendTest', input);
            testOutput.textContent = receipt(res, ['status', 'provider', 'httpStatus', 'reasonCode']);
            attempt = undefined;
            testForm.elements.confirmed.checked = false;
          } catch (err) {
            testOutput.textContent = err instanceof Error ? err.message : 'Test send failed';
          } finally {
            send.disabled = false;
          }
        });
      }
    })();
  </script>
</body>
</html>
`;

export default inspectorHtml;

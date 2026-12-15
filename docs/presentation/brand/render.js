const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll(
    '"',
    '&quot;',
  );
globalThis.pad = (n) => String(n).padStart(2, '0');
function table(rows) {
  return '<dl class="list">' +
    rows.map(([a, b]) => '<div><dt>' + esc(a) + '</dt><dd>' + esc(b) + '</dd></div>').join('') +
    '</dl>';
}
globalThis.testView = function (k, i) {
  switch (k) {
    case 'start':
      return architecture(i) + '<div class="call"><code>' +
        [
          'sdk.clients.orders.get({ id, region })',
          'sdk.clients.orders.get({ id, region })',
          'send-receipt',
          'OrderPlaced',
        ][i] + '</code></div>';
    case 'sdk':
      return contractChange(i);
    case 'auth':
      return gates(i, ['Identity', 'Role', 'Handler']) +
        table([['Session', ['None', 'Customer', 'Operator'][i]], [
          'Result',
          ['401', '403', 'Allowed'][i],
        ]]);

    case 'trace':
      return trace(i);
    case 'saga':
      return fork(
        i,
        'Stock held',
        'Paid',
        'Release stock',
        ['Awaiting payment', 'PaymentReceived', 'PaymentOverdue'][i],
      );
    case 'triggers':
      return gates(i === 0 ? 0 : 2, ['Signature', 'Parse', 'Queue']) +
        table([['Job', i ? 'send-receipt' : 'None']]);
    case 'cache':
      return hundred([1, 4, 100][i]);
    case 'ai':
      return '<div class="log"><div class="small">Tool call</div><code>order-status</code>' +
        table([['orderId', i === 2 ? 'SO-99999' : 'SO-10480'], [
          'Session',
          i === 1 ? 'C-42' : 'C-17',
        ]]) + '<div class="small">Returned to model</div><code class="answer">' + ('…') +
        '</code></div>';
    case 'service':
      return table([['Entry point', ['defineService', 'createService', 'CacheStore'][i]], [
        'Change',
        ['Config', 'Middleware order', 'Storage adapter'][i],
      ], ['Order contract', 'Unchanged']]);
    case 'plugin':
      return fork(
        i + 1,
        '@acme/webhooks',
        'Service',
        'Frontend',
        i ? 'Key configured?' : 'webhooks-api',
      );
    case 'notify':
      return i
        ? fork(0, 'Orders', 'In-app', 'Push', 'Default channels')
        : table([['Kind', 'order.shipped'], ['orderId', 'SO-10480'], [
          'carrier',
          'Northwind Express',
        ]]);
    case 'ui':
      return '<a class="capture" href="' + assets.themes[i] +
        '" download="Orders.png"><img alt="Orders in ' + chapter[4].split('|')[i] +
        '. Download full-size capture" src="' + assets.themes[i] + '"></a>';
    case 'agents':
      return '<div class="log"><div class="small">' +
        ['Initialize', 'Check the registry', 'Inspect the run'][i] + '</div><code>' +
        ['netscript agent init --with-docs', 'netscript plugin doctor', 'list_runs → get_run'][i] +
        '</code></div>';
  }
};
function trace(i) {
  const [type, name, start, ms] = assets.spans[i], dur = start + ms;
  const note = type === 'task'
    ? 'No. It started 25 ms after the response.'
    : start >= 45
    ? 'Started ' + (start - 45) + ' ms after the response.'
    : dur === 45
    ? 'Finished with the response.'
    : 'Finished ' + (45 - dur) + ' ms before the response.';
  return '<section class="waterfall" aria-label="Example trace for SO-10480"><div class="readout"><div><code>' +
    name + '</code><div class="when">' + start + '–' + dur + ' ms</div></div><div class="num">' +
    ms + '<small> ms</small></div></div><p class="verdict">' + note +
    '</p><div class="axis"><span>Span</span><div class="scale"><span>0</span><span>45 ms</span><span>150</span></div><span>ms</span></div>' +
    assets.spans.map(([, t, a, b], j) =>
      '<button data-set="' + j + '" class="lane" aria-label="' + esc(t) + ' from ' + a + ' to ' +
      (a + b) + ' milliseconds" aria-pressed="' + (j === i) + '"><span>' +
      ['Web', 'RPC', 'Command', 'Queue', 'Saga', 'Risk task', 'Receipt', 'Stream'][j] +
      '</span><span class="track"><span class="spanbar" style="left:' + a / 1.5 + '%;width:' +
      b / 1.5 + '%"></span></span><span>' + b + '</span></button>'
    ).join('') +
    '<div class="legend"><i></i>Response at 45 ms</div></section>';
}
const provider = {
  'first-party': 'Framework',
  'third-party': 'Package',
  mixed: 'Mixed',
  custom: 'Custom',
};
globalThis.compare = function (id) {
  const ns = assets.apps.find((a) => a.id.startsWith('netscript')),
    peer = assets.apps.find((a) => a.id === id) ||
      assets.apps.find((a) => a.label.includes('PHP-FPM') && a.label.includes('Laravel'));
  return '<h3>Who provides each feature?</h3><p>Default implementations on PostgreSQL. These labels describe the code in the test. Some implementations have no timing results.</p><label for="peer">Compare NetScript with</label><select id="peer">' +
    assets.apps.filter((a) => a !== ns).map((a) =>
      '<option value="' + esc(a.id) + '" ' + (peer === a ? 'selected' : '') + '>' + esc(a.label) +
      '</option>'
    ).join('') + '</select>' +
    '<div class="providers"><div><span>Feature</span><span>NetScript</span><span>' +
    esc(peer.label.split(' ')[0]) + '</span></div>' +
    ns.features.map(([k, h], j) =>
      '<details><summary><span>' +
      ['Validation', 'Auth', 'Rate limits', 'Cache', 'Writes', 'Tracing'][j] + '</span><span>' +
      provider[k] + '</span><span>' + provider[peer.features[j][0]] +
      '</span></summary><p><b>NetScript</b><br>' + esc(h) + '</p><p><b>' + esc(peer.label) +
      '</b><br>' + esc(peer.features[j][1]) + '</p></details>'
    ).join('') + '</div>';
};

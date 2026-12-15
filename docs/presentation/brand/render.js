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
    case 'sdk':
      return contractChange(i);
    case 'auth':
      return routeChecks('auth', i);
    case 'triggers':
      return routeChecks('triggers', i ? 2 : 0);
    case 'cache':
      return hundred([1, 4, 100][i]);
    case 'ai':
      return toolView(i);
    case 'service':
      return layerView(i);
    case 'plugin': {
      const { services, frontend } = orderExamples.hooks.contributions;
      if (!i) {
        return table([
          ['Service', services[0].name],
          ['Entrypoint', services[0].entrypoint],
          ['Frontend', frontend.export],
        ]);
      }
      return '<div class="settings"><button data-signing aria-pressed="true"><i></i>Signing key configured</button>' +
        '<div class="secretResponse" role="status">' + esc(secretJSON(true)) + '</div></div>';
    }
    case 'notify':
      return i ? channels() : table([['Kind', 'order.shipped'], ['orderId', 'SO-10480'], [
        'carrier',
        'Northwind Express',
      ]]);
    case 'ui': {
      const name = chapter[4].split('|')[i], url = assets.themes[i];
      return '<button class="capture" data-zoom aria-haspopup="dialog"><img alt="Enlarge the ' +
        name +
        ' orders screen" src="' + url +
        '"></button><dialog id="capture-view" aria-label="Orders in ' + name +
        '"><form method="dialog"><span>' + name + '</span><a href="' + url +
        '" download="Orders-' + name + '.png">Download</a><button>Close ×</button></form>' +
        '<div tabindex="0"><img alt="Orders in ' + name + '" src="' + url + '"></div></dialog>';
    }
    case 'agents':
      return table(
        [
          [['Workspace', 'Agent instructions'], ['Documentation', 'Local copy'], [
            'Plugin registry',
            'Doctor checks',
          ]],
          [['Launch', 'Aspire'], ['Inspect', 'Service health'], ['Follow', 'Request trace']],
          [['list_runs', 'Find the run ID'], ['get_run', 'Inspect the failure'], [
            'find_guidance',
            'Locate the relevant guide',
          ]],
        ][i],
      );
  }
};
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

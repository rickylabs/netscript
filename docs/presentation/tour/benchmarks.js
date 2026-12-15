(() => {
  const $ = (id) => document.getElementById(id);
  const { scale, join, deployment, apps } = JSON.parse($('report').textContent);
  const num = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const hot = '#ff7858', cool = '#84dacc', grid = '#383635', muted = '#b5b3ae';
  function plot(key, w, h, label) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
    $(key).replaceChildren(svg);
    function draw(tag, atts = {}, text, parent = svg) {
      const n = document.createElementNS(svg.namespaceURI, tag);
      for (const [k, v] of Object.entries(atts)) n.setAttribute(k, v);
      if (text !== undefined) n.textContent = text;
      parent.append(n);
      return n;
    }
    const line = (x1, y1, x2, y2, stroke = grid, opts = {}) =>
      draw('line', { x1, x2, y1, y2, stroke, ...opts });
    const txt = (x, y, t, anchor = 'start', fill = muted, size = 13) =>
      draw('text', { x, y, fill, 'text-anchor': anchor, 'font-size': size }, t);
    const dot = (cx, cy, r, fill, stroke = '#121211') =>
      draw('circle', { cx, cy, r, fill, stroke, 'stroke-width': 2 });
    return { svg, draw, line, txt, dot };
  }
  function table(id, labels, rows) {
    const t = node('table');
    t.createTHead().insertRow().append(...labels.map((x) => node('th', x)));
    const body = t.createTBody();
    for (const row of rows) body.insertRow().append(...row.map((x) => node('td', x)));
    $(id).replaceChildren(t);
  }
  function group(id, current, select) {
    const buttons = Array.from($(id).querySelectorAll('button'));
    buttons.forEach((b, i) => {
      b.setAttribute('aria-pressed', String(current === i));
      b.onclick = () => select(i);
    });
  }
  const names = ['Default', 'Tuned'];
  let cpu = 2, version = 1;
  const width = (id, min, max) => Math.min(max, Math.max(min, $(id).clientWidth));
  function capacity() {
    const record = scale[version].rows[cpu];
    const { sloRps, winP50Ms, winP99Ms, nextFailRps, nextFailP99Ms, vcpu } = record;
    $('rps').textContent = sloRps;
    $('at-rate').textContent = 'at ' + sloRps + ' req/s';
    group('cpu', cpu, (i) => {
      cpu = i;
      capacity();
    });
    group('legend', 1 - version, (i) => {
      version = 1 - i;
      capacity();
    });
    const w = width('scale', 260, 840), h = 265;
    const { svg, draw, line, txt, dot } = plot(
      'scale',
      w,
      h,
      'Requests per second by CPU count. Exact results in the data table.',
    );
    const left = 45, right = w - 25;
    const x = (i) => left + ([1, 2, 4][i] - 1) * (right - left) / 3;
    const y = (r) => 221 - r / 800 * 194;
    for (let rate = 0; rate <= 800; rate += 200) {
      line(left, y(rate), right, y(rate), grid, { 'stroke-dasharray': rate ? '3 4' : 'none' });
      txt(left - 9, y(rate) + 4, rate, 'end', muted, 12);
    }
    const grad = draw('linearGradient', { id: 'fade', x1: 0, x2: 0, y1: 0, y2: 1 });
    const color = version ? hot : cool;
    draw('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': .32 }, undefined, grad);
    draw('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0 }, undefined, grad);
    line(x(cpu), 16, x(cpu), 221, '#aaa6a2', { 'stroke-dasharray': '3 4' });
    for (const i of [1 - version, version]) {
      const rows = scale[i].rows;
      const points = rows.map((row, j) => [x(j), y(row.sloRps)]);
      const path = 'M' + points.join(' L');
      if (i === version) draw('path', { d: path + ' V221 H' + left + ' Z', fill: 'url(#fade)' });
      draw('path', {
        d: path,
        fill: 'none',
        stroke: i ? hot : cool,
        'stroke-width': i === version ? 3 : 2,
        'stroke-linejoin': 'round',
        'stroke-dasharray': i === version ? 'none' : '5 4',
      });
      for (const [j, [cx, cy]] of points.entries()) {
        if (j === cpu && i === version) dot(cx, cy, 12, color + '36', 'none');
        dot(cx, cy, j === cpu && i === version ? 6 : 4.5, i ? hot : cool);
        if (i === version) {
          txt(cx, j === 0 && i === 1 ? cy + 21 : cy - 16, rows[j].sloRps, 'middle', '#fff', 14);
        }
      }
    }
    for (let i = 0; i < 3; i++) {
      txt(x(i), 247, scale[0].rows[i].vcpu + ' vCPU', 'middle', i === cpu ? '#fff' : muted, 12);
      const start = i ? (x(i) + x(i - 1)) / 2 : 0;
      const end = i < 2 ? (x(i) + x(i + 1)) / 2 : w;
      const hit = draw('rect', {
        x: start,
        width: end - start,
        y: 0,
        height: h,
        fill: 'transparent',
        cursor: 'pointer',
      });
      hit.onclick = () => {
        cpu = i;
        capacity();
      };
      draw(
        'title',
        {},
        names.map((n, j) => n + ' ' + scale[j].rows[i].sloRps + ' req/s').join(' / '),
        hit,
      );
    }
    svg.style.touchAction = 'pan-y';
    const gauge = plot('dial', 310, 190, '99th percentile ' + winP99Ms + ' ms. Threshold 100 ms.');
    const coord = (
      fraction,
      r = 116,
    ) => [155 - Math.cos(fraction * Math.PI) * r, 145 - Math.sin(fraction * Math.PI) * r];
    for (let i = 0; i <= 80; i++) {
      gauge.line(
        ...coord(i / 80, i % 8 === 0 ? 96 : 101),
        ...coord(i / 80),
        i / 80 <= winP99Ms / 100 ? color : '#393938',
        { 'stroke-width': 2.9 },
      );
    }
    gauge.txt(155, 115, winP99Ms, 'middle', '#fff', 36);
    gauge.txt(155, 140, 'p99 / ms', 'middle', muted, 13);
    gauge.txt(39, 170, '0', 'middle');
    gauge.txt(271, 170, '100 ms', 'middle');
    $('boundary').replaceChildren();
    for (
      const [label, data] of [['Median', winP50Ms + ' ms'], [
        'Failed at ' + nextFailRps + ' req/s',
        nextFailP99Ms + ' ms p99',
      ]]
    ) {
      $('boundary').append(node('span', label), node('b', data));
    }
    const a = scale[0].rows[cpu].sloRps, b = scale[1].rows[cpu].sloRps;
    $('load-notes').textContent = 'With auth caching and singleflight, capacity ' +
      (a > b ? 'fell' : 'rose') + ' from ' + a + ' to ' + b + ' req/s on ' + vcpu + ' vCPU.';
  }
  table(
    'capacity-table',
    [
      'Configuration',
      'vCPU',
      'Passing req/s',
      'p50 ms',
      'p99 ms',
      'Peak MiB',
      'Failed req/s',
      'Failed p99 ms',
    ],
    scale.flatMap(({ rows }, j) =>
      rows.map(
        (r) => [
          names[j],
          r.vcpu,
          r.sloRps,
          r.winP50Ms,
          r.winP99Ms,
          r.peakWholeRamMiB,
          r.nextFailRps,
          r.nextFailP99Ms,
        ],
      )
    ),
  );
  const labels = {
    'first-party': 'Framework',
    'third-party': 'Package',
    custom: 'Custom',
    mixed: 'Mixed',
  };
  const featureNames = [
    'Validation',
    'Auth and roles',
    'Rate limits',
    'Cache',
    'Durable writes',
    'Tracing',
  ];
  let variant = 'default', peerId = 'laravel-fpm';
  const selector = $('peer');
  const label = (a) => a.label.replace(/ \(tuned\)$/i, '');
  function chooseVariant(index) {
    variant = index ? 'tuned' : 'default';
    const peers = apps.filter((a) => a.variant === variant && !a.id.startsWith('netscript'));
    const previous = peerId.replace(/-tuned$/, '');
    peerId = (peers.find((a) => a.id.replace(/-tuned$/, '') === previous) ??
      peers.find((a) => a.id.startsWith('laravel-fpm')) ?? peers[0]).id;
    group('variant', index, chooseVariant);
    selector.replaceChildren();
    for (const language of [...new Set(peers.map((a) => a.language))].sort()) {
      const group = node('optgroup');
      group.label = language;
      for (const a of peers.filter((a) => a.language === language)) {
        group.append(new Option(label(a), a.id));
      }
      selector.append(group);
    }
    $('shortcuts').replaceChildren();
    for (
      const [key, name] of [
        ['laravel-fpm', 'Laravel'],
        ['nextjs', 'Next.js'],
        ['spring', 'Spring Boot'],
        ['dotnet-minimal', '.NET'],
        ['rails', 'Rails'],
        ['fastapi', 'FastAPI'],
        ['go-gin', 'Gin'],
        ['rust-axum', 'Axum'],
      ]
    ) {
      const peer = peers.find((a) => a.id === key || a.id === key + '-tuned');
      if (!peer) continue;
      const b = node('button', name);
      b.value = peer.id;
      b.onclick = () => compare(peer.id);
      $('shortcuts').append(b);
    }
    $('all-apps').textContent = 'Compare all ' + (peers.length + 1) + ' implementations';
    const matrix = $('matrix').tBodies[0];
    matrix.replaceChildren();
    for (
      const app of [
        apps.find((a) => a.variant === variant && a.id.startsWith('netscript')),
        ...peers,
      ]
    ) {
      const tr = matrix.insertRow();
      const th = node('th');
      th.scope = 'row';
      const b = node('button', label(app));
      b.disabled = app.id.startsWith('netscript');
      b.onclick = () => {
        compare(app.id);
        $('overview').open = false;
        selector.focus({ preventScroll: true });
        document.querySelector('.compare').scrollIntoView({ block: 'start' });
      };
      th.append(b);
      tr.append(th);
      for (const [i, [kind, text]] of app.features.entries()) {
        const td = tr.insertCell();
        const mark = node('span', null, 'kind ' + kind);
        mark.append(node('span', labels[kind], 'sr-only'));
        td.title = featureNames[i] + ' / ' + labels[kind] + ' / ' + text;
        td.append(mark);
      }
    }
    compare(peerId);
  }
  selector.onchange = () => compare(selector.value);
  function compare(id) {
    peerId = id;
    selector.value = id;
    $('choice').textContent = selector.selectedOptions[0].text;
    for (const b of $('shortcuts').children) b.setAttribute('aria-pressed', String(id === b.value));
    const pair = [
      apps.find((a) => a.variant === variant && a.id.startsWith('netscript')),
      apps.find((a) => a.id === id),
    ];
    $('ours').textContent = label(pair[0]);
    const matrix = $('providers');
    matrix.replaceChildren();
    for (const [i, title] of featureNames.entries()) {
      const row = node('div', null, 'match');
      row.append(node('b', title));
      for (const a of pair) {
        const [kind, source] = a.features[i];
        const cell = node('div');
        const explanation = node('div', null, 'source');
        const tokens = source.split(/(?<=[a-z])(?=[A-Z])|(?<=[/._])/);
        for (const token of tokens) explanation.append(token, document.createElement('wbr'));
        cell.append(node('span', labels[kind], 'kind ' + kind), explanation);
        row.append(cell);
      }
      matrix.append(row);
    }
    const notes = node('div', null, 'match');
    notes.append(node('b', 'Runtime'));
    for (const a of pair) {
      const cell = node('div', a.runtime, 'runtime');
      cell.append(node('div', a.dataLayerName));
      if (a.tuning?.length) {
        const details = node('details');
        details.append(node('summary', 'Tuning'));
        for (const change of a.tuning) details.append(node('p', change));
        cell.append(details);
      }
      notes.append(cell);
    }
    $('provider-notes').replaceChildren(notes);
  }
  chooseVariant(0);
  const clients = {
    'netscript-s9 (pg-fast opt-in)': 'NetScript / pg-fast',
    'netscript-s9 (raw-pg)': 'NetScript / raw pg',
    'netscript-s9 (Prisma PG Def)': 'NetScript / Prisma',
    'nestjs-s9 (TypeORM PG)': 'NestJS / TypeORM',
    'encore-s9 (SQLDatabase PG)': 'Encore.ts / SQLDatabase',
  };
  const colors = [hot, '#fac287', '#ffd7ba', cool, '#b3a3ea'];
  const client = (r) => clients[r.stack] ?? r.stack;
  let focus = 0;
  function scatter() {
    const w = width('scatter', 255, 760), h = 300;
    const { txt, line, dot, draw } = plot(
      'scatter',
      w,
      h,
      'Joined pages per second on the horizontal axis and peak memory on the vertical axis.',
    );
    const x = (v) => 43 + (w - 75) * v / 3700;
    const y = (v) => 248 - (v - 250) * 2.8;
    txt(6, 14, 'Peak MiB', 'start', muted, 12);
    for (const v of [250, 275, 300, 325]) {
      line(x(0), y(v), w - 12, y(v), grid, { 'stroke-dasharray': '3 4' });
      txt(34, y(v) + 5, v, 'end', muted, 12);
    }
    for (const v of [0, 1000, 2000, 3000]) {
      line(x(v), y(250), x(v), y(325), grid, { 'stroke-dasharray': '3 4' });
      txt(x(v), 270, num(v), 'middle', muted, 12);
    }
    txt(w - 12, 296, 'Pages / s', 'end', muted, 12);
    const active = join[focus], c = colors[focus];
    const a = x(active.primaryValue), b = y(active.ramMiB);
    line(a, y(250), a, b, c, { 'stroke-dasharray': '4 3' });
    line(x(0), b, a, b, c, { 'stroke-dasharray': '4 3' });
    dot(a, b, 16, c + '24', 'transparent');
    for (const [i, r] of join.entries()) {
      const cx = x(r.primaryValue), cy = y(r.ramMiB);
      const mark = dot(cx, cy, i === focus ? 9 : 6, colors[i]);
      mark.style.cursor = 'pointer';
      mark.onclick = () => highlight(i);
      draw(
        'title',
        {},
        client(r) + ' / ' + num(r.primaryValue) + ' pages per second, ' + r.ramMiB + ' MiB',
        mark,
      );
    }
    txt(
      a + (a > w * .6 ? -6 : 6),
      b - 22,
      num(active.primaryValue),
      a > w * .6 ? 'end' : 'start',
      c,
      14,
    );
  }
  function highlight(i) {
    focus = i;
    Array.from($('points').children).forEach((b, j) =>
      b.setAttribute('aria-pressed', String(i === j))
    );
    scatter();
  }
  for (const [i, row] of join.entries()) {
    const button = node('button');
    button.style.setProperty('--point', colors[i]);
    button.append(
      node('span', client(row)),
      node('b', num(row.primaryValue)),
      node('span', row.ramMiB + ' MiB'),
    );
    button.onclick = () => highlight(i);
    $('points').append(button);
  }
  highlight(0);
  table(
    'join-table',
    ['Client', 'Pages / s', 'Peak MiB', 'Image MB'],
    join.map((r) => [client(r), r.primaryValue, r.ramMiB, r.imageMB]),
  );
  const builds = ['Source', 'Compiled'];
  const compiled = deployment.find((row) => row.id === 'netscript-compiled-pg');
  $('boot').textContent = compiled.coldStartP50Ms;
  $('image-size').textContent = compiled.imageMB;
  $('ram').textContent = compiled.steadyRamMiB;
  table(
    'deploy-table',
    ['Build', 'Cold p50 ms', 'Cold p95 ms', 'Image MB', 'Idle MiB', 'Steady MiB'],
    deployment.map((
      r,
      i,
    ) => [builds[i], r.coldStartP50Ms, r.coldStartP95Ms, r.imageMB, r.idleRamMiB, r.steadyRamMiB]),
  );
  function footprint() {
    const cold = plot('cold', 315, 202, 'Cold start p50 and p95 by build in milliseconds');
    const size = plot('sizes', 315, 202, 'Relative image area by build in megabytes');
    const memory = plot('memory', 315, 202, 'Idle and steady memory in MiB');
    const toX = (v) => 15 + v / 1500 * 280;
    for (const n of [0, 500, 1000, 1500]) {
      cold.line(toX(n), 40, toX(n), 163, grid, { 'stroke-dasharray': '3 4' });
      cold.txt(toX(n), 185, n, 'middle', muted, 11);
    }
    memory.txt(65, 185, 'Idle', 'middle');
    memory.txt(233, 185, 'Steady', 'middle');
    for (const [i, r] of deployment.entries()) {
      const color = i ? hot : cool;
      const y = 57 + i * 79;
      cold.txt(6, y - 27, builds[i] + '   p50–p95', 'start', color, 13);
      const x1 = toX(r.coldStartP50Ms), x2 = toX(r.coldStartP95Ms);
      cold.line(x1, y, x2, y, color, { 'stroke-width': 3 });
      cold.dot(x1, y, 6, color);
      cold.dot(x2, y, 5, '#121211', color);
      cold.txt(x1 - 12, y + 4, r.coldStartP50Ms, 'end', '#fff', 12);
      cold.txt(x2 + 12, y + 4, r.coldStartP95Ms, 'start', '#fff', 12);
      // Area, rather than diameter, is proportional to image bytes.
      const cx = i ? 235 : 89, radius = 68 * Math.sqrt(r.imageMB / deployment[0].imageMB);
      size.dot(cx, 85, radius, color + '17', color);
      size.txt(cx, 90, r.imageMB, 'middle', '#fff', 16);
      size.txt(cx, 185, builds[i], 'middle', color);
      const y1 = 180 - r.idleRamMiB * .52, y2 = 180 - r.steadyRamMiB * .52;
      memory.line(65, y1, 233, y2, color, { 'stroke-width': 2.4 });
      memory.dot(65, y1, 5, color);
      memory.dot(233, y2, 5, color);
      memory.txt(52, y1 + 4, r.idleRamMiB, 'end', '#fff', 12);
      memory.txt(245, y2 + 4, r.steadyRamMiB, 'start', '#fff', 12);
      memory.txt(138, (y1 + y2) / 2 - 15, builds[i], 'middle', color, 13);
    }
  }
  capacity();
  footprint();
  new ResizeObserver(capacity).observe($('scale'));
  new ResizeObserver(scatter).observe($('scatter'));
})();

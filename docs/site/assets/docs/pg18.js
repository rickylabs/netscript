// Shared by the manual, the tour and its standalone export. Never rank screening runs.
(() => {
  const mib = 1024 ** 2;
  const metrics = [
    ['throughput64Rps', 'Correct responses', 'req/s', 1, 1],
    ['p99MsAt64Connections', '99th percentile', 'ms', 1, 1],
    ['cpuMsPerRequestAt50Rps.deployment', 'Application CPU', 'ms/req', 1, 3],
    ['cpuMsPerRequestAt50Rps.total', 'Total CPU', 'ms/req', 1, 3],
    ['peakMemoryBytes.deployment', 'Peak app memory', 'MiB', mib, 1],
    ['peakMemoryBytes.total', 'Peak total memory', 'MiB', mib, 1],
    ['coldReadyMs', 'Cold start', 'ms', 1, 1],
    ['warmReadyMs', 'Warm start', 'ms', 1, 1],
    ['imageBytes.deployment', 'Application image', 'MiB', mib, 1],
    ['imageBytes.total', 'All images', 'MiB', mib, 1],
  ];
  const views = [
    ['Traffic', '64 concurrent connections'],
    ['CPU time', '50 requests per second'],
    ['Memory', 'Peak at 64 connections'],
    ['Startup', 'Time to first database response'],
    ['Images', 'Container size'],
  ];
  const fmt = (n, p = 1) => n.toLocaleString('en-US', { maximumFractionDigits: p });
  const escape = (s) =>
    String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll(
      '"',
      '&quot;',
    );
  function mount(root, report) {
    const state = {
      layout: 'graph',
      measure: '0',
      focus: 'netscript',
      mode: 'batteries',
      cpu: '1',
      view: '0',
      variant: 'default',
    };
    const variants = [...new Set(report.cells.map((c) => c.variant))];
    function choices(key, name, options) {
      return '<div class="pg-options" data-control="' + key + '" role="group" aria-label="' + name +
        '">' +
        options.map(([id, label]) =>
          '<button type="button" data-pg="' + key + '" value="' + id + '" aria-pressed="' +
          (state[key] === String(id)) + '">' + label + '</button>'
        ).join('') + '</div>';
    }
    root.innerHTML = '<div class="pg-controls">' +
      choices('layout', 'Display', [['graph', 'Charts'], ['list', 'List']]) +
      choices('mode', 'Workload', [['raw', 'Database routes'], ['batteries', 'Full application']]) +
      (variants.length > 1
        ? choices(
          'variant',
          'Configuration',
          variants.map((v) => [v, v === 'default' ? 'Default' : 'Tuned']),
        )
        : '') +
      '</div><p class="pg-description"></p>' +
      '<div class="pg-controls">' +
      choices('view', 'Metric', views.map(([title], i) => [i, title])) +
      choices('cpu', 'CPU budget', [1, 2, 4].map((n) => [n, n + ' vCPU'])) + '</div>' +
      '<div class="pg-result" aria-live="polite"></div><details><summary>Test conditions</summary><p>The NetScript project wrote and ran these tests on one shared AMD Ryzen 7 255 with PostgreSQL 18. Four vCPUs share two physical cores. Application figures include workers. Totals include Redis, PostgreSQL and the telemetry collector where used.</p><p>Each value is the median. Ranges show the smallest and largest observations. A missing value means the step was unavailable or failed its checks. The 30-start experiment has its own samples.</p><p>Protocol ' +
      escape(report.protocol) + ' / <time>' + escape(report.generatedAt) + '</time></p></details>';
    function refresh() {
      const { view, mode, cpu, variant } = state;
      const select = (c) => c.cpu === cpu && c.mode === mode;
      const groups = new Map();
      const released = report.cells.filter((c) => select(c) && c.variant === variant);
      const preview = variant === 'default' ? report.preview.filter(select) : [];
      for (const c of [...released, ...preview]) {
        const key = c.cohort + ' / ' + c.stage;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(c);
      }
      root.querySelector('.pg-description').textContent = mode === 'raw'
        ? 'List, read, create, edit and delete posts in PostgreSQL.'
        : 'The same routes with validation, role checks, rate limits, caching, durable writes and tracing.';
      root.querySelectorAll('[data-pg]').forEach((b) =>
        b.setAttribute('aria-pressed', String(state[b.dataset.pg] === b.value))
      );
      const statFor = (c, id) =>
        view === '3' && c.values['starts.coldMs'] && c.values['starts.warmMs']
          ? c.values[id === 'coldReadyMs' ? 'starts.coldMs' : 'starts.warmMs']
          : c.values[id];
      const repeated = (c) =>
        view === '3' && c.values['starts.coldMs'] && c.values['starts.warmMs'];
      const pair = view === '0'
        ? [metrics[0], metrics[1], metrics[4]]
        : metrics.slice(2 * Number(view), 2 * Number(view) + 2);
      root.dataset.traffic = String(view === '0');
      root.dataset.layout = state.layout;
      // The endpoints are observed medians, including total simultaneous memory.
      // Do not sum independent percentiles or per-container peaks.
      function axisMax(n) {
        const order = 10 ** Math.floor(Math.log10(Math.max(1e-6, n) / 4));
        return 4 * order * [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10]
          .find((s) => 4 * s * order >= n);
      }
      function pairedChart(items, cohortRows) {
        if (!items.length) return '';
        const unit = pair[0][2];
        const sizes = view === '4';
        const titles = view === '3' ? ['Cold', 'Warm'] : ['Application', 'Total'];
        // Use one origin and one scale, including the separately labelled preview.
        // Only startup draws the observed ranges, so only it needs the maximum endpoint.
        const max = Math.max(
          0,
          ...cohortRows.flatMap((c) =>
            pair.map(([k, , , d]) => (statFor(c, k)?.[view === '3' ? 2 : 0] ?? 0) / d)
          ),
        );
        const bound = axisMax(max);
        const scale = (n) => 100 * n / bound;
        const active = items.find((c) => c.id === state.focus) || items[0];
        const name = (c) => c.variant === 'preview' ? 'NetScript 0.1.0 preview' : c.label;
        const compact = (c) =>
          ({
            netscript: 'NetScript',
            nextjs: 'Next.js',
            'netscript-preview': 'Preview',
            'laravel-fpm': 'Laravel FPM',
            'laravel-octane': 'Laravel Octane',
          })[c.id] || name(c);
        const trialCount = (c) =>
          repeated(c) ? '30 starts each' : c.count + (c.count === 1 ? ' trial' : ' trials');
        const show = (c, detail) =>
          pair.map(([id, , , d, dp], i) => {
            const stat = statFor(c, id);
            const median = stat ? fmt(stat[0] / d, dp) + ' ' + unit : 'Not measured';
            if (!detail) return titles[i] + ' ' + median;
            const range = stat && (repeated(c) || c.count > 1)
              ? fmt(stat[1] / d, dp) + ' – ' + fmt(stat[2] / d, dp)
              : '';
            return '<div><span>' + titles[i] + '</span><strong>' + median +
              '</strong><small>' + range + '</small></div>';
          }).join(detail ? '' : ', ');
        const rows = items.map((c) => {
          const [a, b] = pair.map(([id, , , d]) => statFor(c, id)?.[0] / d);
          let art = '<span class="pg-null">Not measured</span>';
          if (Number.isFinite(a) && Number.isFinite(b)) {
            const w = scale(a), end = scale(b);
            if (sizes) {
              // For square glyphs, area encodes bytes. Both sides share the same denominator.
              art = '<span class="pg-squares"><i style="width:' + Math.sqrt(end) * 10 +
                '%"></i><b style="width:' + Math.sqrt(w) * 10 + '%"></b></span>';
            } else if (view === '3') {
              art = '<span class="pg-starts">' + pair.map(([id]) => {
                const [med, lo, hi] = statFor(c, id);
                return '<span><i style="left:' + scale(lo) + '%;width:' + (scale(hi) - scale(lo)) +
                  '%"></i><b style="left:' + scale(med) + '%"></b></span>';
              }).join('') + '</span>';
            } else if (view === '1') {
              art = '<span class="pg-stack"><i style="width:' + end + '%"></i><b style="width:' +
                w +
                '%"></b></span>';
            } else {
              art = '<span class="pg-between"><em style="left:' + Math.min(w, end) + '%;width:' +
                Math.abs(w - end) + '%"></em><i style="left:' + end + '%"></i><b style="left:' + w +
                '%"></b></span>';
            }
          }
          const content = '<span class="pg-label">' + escape(compact(c)) +
            '</span><span class="pg-instrument" aria-hidden="true">' + art + '</span>';
          if (items.length === 1) return '<div class="pg-range">' + content + '</div>';
          return '<button type="button" class="pg-range" data-pg="focus" value="' +
            escape(c.id) + '" aria-pressed="' + (active === c) + '" aria-label="' +
            escape(name(c) + ', ' + trialCount(c) + ', ' + show(c, false)) + '">' +
            content + '</button>';
        }).join('');
        const ruler = sizes ? '' : '<div class="pg-ruler" aria-hidden="true">' +
          [0, 1, 2, 3, 4].map((n) =>
            '<span style="left:' + n * 25 + '%">' + fmt(bound * n / 4, 3) + '</span>'
          ).join('') + '</div>';
        const hue = active.variant === 'preview' ? 'var(--pg-preview)' : 'var(--pg-accent)';
        return '<div class="pg-pairs" style="--active:' + hue + '">' +
          '<div class="pg-label">' + escape(name(active)) + '<small>' + trialCount(active) +
          '</small></div><div class="pg-values">' + show(active, true) +
          '</div><div class="pg-board' + (sizes ? ' sizes' : '') + '">' +
          ruler + rows + '</div></div>';
      }
      let nextId = 0;
      // Use separate scales for each measure. Split a series at every missing cell.
      function graphics(cohort, stage, track, cohortRows) {
        const uid = 'ns-fill-' + (++nextId);
        const preview = track === 'preview';
        const pool = (preview ? report.preview : report.cells).filter((c) =>
          c.mode === mode && c.stage === stage && c.cohort === cohort && c.variant === track
        );
        if (view !== '0') return pairedChart(pool.filter((c) => c.cpu === cpu), cohortRows);
        const budgets = ['1', '2', '4'];
        const ids = [...new Set(pool.map((c) => c.id))];
        const series = ids.map((id, j) => {
          const a = pool.filter((c) => c.id === id);
          return {
            id,
            title: preview ? 'NetScript 0.1.0 preview' : a[0].label,
            rows: budgets.map((b) => a.find((c) => c.cpu === b)),
            color: preview ? 'var(--pg-preview)' : id === 'netscript' ? 'var(--pg-release)' : [
              'var(--pg-peer-1)',
              'var(--pg-peer-2)',
              'var(--pg-peer-3)',
              'var(--pg-peer-4)',
              'var(--pg-peer-5)',
            ][(j + 4) % 5],
          };
        });
        if (!series.length) return '';
        const m = pair[Number(state.measure)] || pair[0];
        const [key, title, unit, d, precision] = m;
        const value = (c) => c && statFor(c, key)?.[0] / d;
        const valid = (x) => Number.isFinite(x);
        const cap = Math.max(1e-6, ...pool.map(value).filter(valid));
        const ceiling = axisMax(cap);
        const x = [0, 100 / 3, 100], y = (n) => 100 - 100 * n / ceiling;
        const sel = budgets.indexOf(cpu);
        const active = series.find((s) => s.id === state.focus) || series[0];
        const point = value(active.rows[sel]);
        const ticks = Array.from(
          { length: 5 },
          (_, i) =>
            '<div class="pg-grid" style="top:' + i * 25 + '%"><span>' +
            fmt(ceiling * (1 - i / 4), ceiling < 10 ? 2 : 1) + '</span></div>',
        ).join('');
        const figures = [], symbols = [];
        for (const a of series) {
          const samples = a.rows.map(value);
          for (let j = 0; j < 3; j++) {
            const v = samples[j];
            if (!valid(v)) continue;
            const here = x[j] + ',' + y(v);
            if (j > 0 && valid(samples[j - 1])) {
              const edge = 'M' + x[j - 1] + ',' + y(samples[j - 1]) + ' L' + here;
              if (a === active) {
                figures.unshift(
                  '<path d="' + edge + ' V100 H' + x[j - 1] + ' Z" fill="url(#' + uid + ')" />',
                );
              }
              figures.push(
                '<path vector-effect="non-scaling-stroke" d="' + edge + '" fill="none" stroke="' +
                  a.color + '" stroke-width="' + (a === active ? 2.6 : 1.6) + '"/>',
              );
            }
            symbols.push(
              '<i class="pg-node ' + (a === active && j === sel ? 'pinned' : '') +
                '" style="--series:' + a.color + ';left:' + x[j] + '%;top:' + y(v) + '%"></i>',
            );
          }
        }
        const caption = escape(active.title);
        const badge = pair.map((_, j) => [j, ['Throughput', 'p99 latency', 'Peak RAM'][j]]);
        const plot = '<div class="pg-area">' + ticks +
          '<svg viewBox="0 0 100 100" preserveAspectRatio="none"><defs><linearGradient id="' + uid +
          '" x1="0" x2="0" y1="0" y2="1"><stop stop-color="' + active.color +
          '" stop-opacity=".38"/><stop offset="1" stop-color="' + active.color +
          '" stop-opacity=".025"/></linearGradient></defs>' + figures.join('') + '</svg>' +
          '<div class="pg-hair" style="left:' + x[sel] + '%"></div>' + symbols.join('') +
          budgets.map((b, j) =>
            '<button type="button" data-pg="cpu" value="' + b + '" aria-pressed="' + (sel === j) +
            '" class="pg-x" style="left:' + x[j] + '%">' + b + ' vCPU</button>'
          ).join('') + '</div>';
        const summary = series.map((a) => {
          const c = a.rows[sel], n = value(c);
          const stat = c && statFor(c, key);
          const count = c ? (repeated(c) ? 30 : c.count) : 0;
          const range = stat && count > 1
            ? fmt(stat[1] / d, precision) + ' – ' + fmt(stat[2] / d, precision)
            : '';
          return '<button class="pg-series" style="--series:' + a.color +
            '" type="button" aria-pressed="' + (a === active) + '" data-pg="focus" value="' +
            escape(a.id) + '"><span>' + escape(a.title) + '</span><span>' +
            (valid(n) ? fmt(n, precision) : 'Not measured') + '</span><small>' + (valid(n)
              ? count + (repeated(c) ? ' starts' : count === 1 ? ' trial' : ' trials')
              : '') +
            '</small><small>' + range + '</small></button>';
        }).join('');
        return '<div class="pg-graph" style="--series:' + active.color + '">' +
          (preview ? '' : choices('measure', 'Plot', badge)) +
          '<div class="pg-head"><div><span>' + caption + '</span><div>' +
          (valid(point) ? '<b>' + fmt(point, precision) + '</b> ' + unit : 'Not measured') +
          '</div></div><span>' + title + '<br>' + cpu + ' vCPU</span></div>' +
          '<div class="pg-chart">' + plot + '</div><div class="pg-keys">' + summary +
          '</div></div>';
      }
      // Each list row expands into the measurements behind that view.
      function inspection(c) {
        const read = (id, name, unit = 'ms', d = 1, p = 2) => {
          const stat = c.values[id];
          const show = (n) => fmt(n / d, p);
          const count = id.startsWith('starts.') ? 30 : c.count;
          return '<div><dt>' + name + '</dt><dd>' + (stat
            ? show(stat[0]) + ' ' + unit +
              (count > 1 ? '<small>' + show(stat[1]) + ' – ' + show(stat[2]) + '</small>' : '')
            : 'Not measured') +
            '</dd></div>';
        };
        const block = (name, lines) => '<div><h4>' + name + '</h4><dl>' + lines + '</dl></div>';
        const rates = [50, 200];
        const footprint = (key) =>
          [['deployment', 'App and workers'], ['withRedis', 'With Redis'], [
            'total',
            'With PostgreSQL and telemetry',
          ]].map(([k, t]) => read(key + '.' + k, t, 'MiB', mib, 1)).join('');
        switch (view) {
          case '0':
            return block(
              '64 connections',
              read('answersInWindowAt64Connections', 'Correct responses', '') +
                read('p50MsAt64Connections', 'Median latency') +
                read('p99MsAt64Connections', 'p99 latency'),
            ) +
              rates.map((n) =>
                block(
                  n + ' requests/s',
                  read('p50MsAt' + n + 'Rps', 'Median latency') +
                    read('p99MsAt' + n + 'Rps', 'p99 latency') +
                    (n === 200 && mode === 'batteries'
                      ? read('cacheHitRatioAt200Rps', 'Cache hits', '%', .01, 1)
                      : ''),
                )
              ).join('');
          case '1':
            return rates.map((n) =>
              block(
                n + ' requests/s',
                [
                  ['deployment', 'App and workers'],
                  ['window', 'During requests'],
                  ['tail', 'After requests'],
                  ['db', 'PostgreSQL'],
                  ['redis', 'Redis'],
                  ['otel', 'Telemetry collector'],
                  ['total', 'Total CPU'],
                ].filter(([k]) => mode !== 'raw' || !['tail', 'redis', 'otel'].includes(k)).map((
                  [k, t],
                ) => read('cpuMsPerRequestAt' + n + 'Rps.' + k, t, 'ms/req', 1, 3)).join(''),
              )
            ).join('') +
              block('No requests', read('idleCpuPctOfOneCore', 'Idle CPU', '% of one core'));
          case '2':
            return block('Idle', footprint('idleMemoryBytes')) +
              block('Peak at 64 connections', footprint('peakMemoryBytes'));
          case '3':
            return block(
              'First database response',
              read('coldReadyMs', 'New container') + read('warmReadyMs', 'Restarted container'),
            ) +
              (repeated(c)
                ? block(
                  'Separate test, 30 starts each',
                  read('starts.coldMs', 'Cold') + read('starts.warmMs', 'Warm'),
                )
                : '');
          case '4':
            return block('Container images', footprint('imageBytes'));
        }
      }
      function group(key, all) {
        const rows = all.filter((c) => c.variant !== 'preview');
        const upcoming = all.filter((c) => c.variant === 'preview');
        const bounds = pair.map(([id]) => Math.max(0, ...all.map((c) => statFor(c, id)?.[2] ?? 0)));
        const values = (c, i) => {
          const [id, title, unit, d, p] = pair[i];
          const stat = statFor(c, id);
          if (!stat) return '<div class="pg-null">Not measured</div>';
          const [med, lo, hi] = stat;
          const rate = (x) => bounds[i] ? 100 * x / bounds[i] : 0;
          const shape = view === '0'
            ? ['bar', 'point', 'pin'][i]
            : ['', 'point', 'bar', 'point', 'bar', 'point'][view];
          return '<div class="pg-reading" aria-label="' + title + '"><strong>' + fmt(med / d, p) +
            '</strong> <small>' + unit + '</small><div aria-hidden="true" class="pg-track ' +
            shape + '" style="--at:' + rate(med) + '%;--lo:' + rate(lo) + '%;--span:' +
            (rate(hi) - rate(lo)) + '%"><i></i><b></b></div>' +
            ((repeated(c) || c.count > 1)
              ? '<span>' + fmt(lo / d, p) + ' – ' + fmt(hi / d, p) + '</span>'
              : '') +
            '</div>';
        };
        const row = (c) => {
          const trial = repeated(c)
            ? '30 starts'
            : c.count + (c.count === 1 ? ' trial' : ' trials');
          return '<details class="pg-detail"><summary><div class="pg-row" data-build="' +
            (c.id === 'netscript' ? 'current' : c.variant === 'preview' ? 'preview' : 'peer') +
            '"><div class="pg-build"><strong>' +
            escape(c.variant === 'preview' ? 'NetScript 0.1.0 preview' : c.label) +
            '</strong><small>' + trial + '</small></div>' +
            pair.map((_, i) => values(c, i)).join('') + '</div></summary><div class="pg-notes">' +
            inspection(c) + '</div></details>';
        };
        const grid = state.layout === 'graph';
        const top = '<div class="pg-legend"><span>Implementation</span>' +
          pair.map(([, t], i) =>
            '<span>' + (view === '0' ? ['Responses/s', 'p99, ms', 'Peak MiB'][i] : t) + '</span>'
          ).join('') + '</div>';
        return '<div class="pg-sub"><strong>' + views[view][1] + '</strong><span>' +
          escape(all[0].stage === 'screening' ? 'Screening' : 'Confirmation') + ' / ' +
          escape(variant) + '</span></div>' +
          (grid
            ? graphics(all[0].cohort, all[0].stage, variant, all)
            : top + rows.map(row).join('')) +
          (upcoming.length
            ? '<div class="pg-preview">Upcoming in 0.1.0 <span>RFC 0019 + oRPC v2 + Hono spike. Unreleased.</span></div>' +
              (grid
                ? graphics(all[0].cohort, all[0].stage, 'preview', all)
                : upcoming.map(row).join(''))
            : '') +
          '<div class="pg-foot">' + escape(key.split(' / ')[0]) + ' · ' +
          escape(report.generatedAt.slice(0, 16).replace('T', ' ')) + ' UTC</div>';
      }
      root.querySelector('.pg-result').innerHTML =
        [...groups].map(([key, rows]) => group(key, rows)).join('') ||
        '<p>Not measured for this configuration.</p>';
    }
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-pg]');
      if (!b) return;
      const { pg } = b.dataset;
      state[pg] = b.value;
      if (pg === 'view') state.measure = '0';
      const restore = root.querySelector('.pg-result').contains(b);
      const nextFocus = [...root.querySelectorAll('[data-pg="' + pg + '"]')].indexOf(b);
      refresh();
      if (restore) {
        root.querySelectorAll('[data-pg="' + pg + '"]')[nextFocus]?.focus({ preventScroll: true });
      }
    });
    function scrub(e) {
      if (e.target.closest('button')) return;
      const node = e.target.closest('.pg-chart');
      if (!node) return;
      if (e.type === 'pointermove' && e.pointerType === 'touch' && !e.buttons) return;
      const bounds = node.querySelector('.pg-area').getBoundingClientRect();
      const t = (e.clientX - bounds.left) / bounds.width;
      const cpu = t < 1 / 6 ? '1' : t < 2 / 3 ? '2' : '4';
      if (state.cpu === cpu) return;
      state.cpu = cpu;
      refresh();
    }
    root.addEventListener('pointermove', scrub);
    root.addEventListener('pointerdown', scrub);
    if (report.comparison) showCapabilities(root, report.comparison);
    refresh();
  }
  function showCapabilities(parent, data) {
    const text = escape;
    const { groups, items, frameworks } = data;
    const [ns, ...peers] = frameworks;
    const root = document.createElement('section');
    root.className = 'pg-cap';
    const names = {
      included: 'Built in',
      'first-party': 'First-party option',
      integration: 'Integration',
      'third-party': 'Third party',
      custom: 'Custom code',
      unsupported: 'Unsupported',
      'not-applicable': 'N/A',
      unverified: 'Not checked',
    };
    const title = (f) => text(f.label) + ' ' + text(f.version);
    root.innerHTML = `<h3>What comes with each framework?</h3>
 <p>The NetScript project reviewed ${items.length} capabilities across ${frameworks.length} frameworks. Most entries come from documentation. Open a row for versions, limits and sources.</p>
 <div class="pg-cap-pick"><label>Compare with<select>${
      peers.map((f, i) => `<option value="${i}">${title(f)}</option>`).join('')
    }</select></label>
 <label>Topic<select>${
      Object.entries(groups).map(([id, label]) =>
        `<option value="${text(id)}">${text(label)}</option>`
      ).join('')
    }<option value="all">All topics</option></select></label></div>
 <div class="pg-cap-sheet"></div><div class="pg-foot">Capability review / ${
      text(data.generatedAt.slice(0, 10))
    }</div>`;
    parent.append(root);
    const [other, group] = root.querySelectorAll('select');
    const kind = (c) =>
      `<span class="pg-level" data-level="${text(c.level)}">${names[c.level]}</span>`;
    const verification = {
      exercised: 'Benchmark app',
      tested: 'Separate test',
      source: 'Source code',
      documented: 'Documentation',
    };
    function fact(c) {
      return (verification[c.verification]
        ? '<div class="pg-foot">' + text(verification[c.verification]) + '</div>'
        : '') +
        `<p>${text(c.summary || c.reason || 'Not checked')}</p>` +
        (c.limits ? `<p>${text(c.limits)}</p>` : '') +
        (c.packages.length ? `<code>${c.packages.map(text).join(', ')}</code>` : '') +
        (c.timed
          ? `<p>Full application test · ${text(c.timed.by)}<br>${text(c.timed.what)}</p>`
          : '') +
        (c.sources.length
          ? `<div class="pg-cites">${
            c.sources.map((s, i) =>
              `<a target="_blank" rel="noopener noreferrer" href="${text(s)}">Source ${i + 1} ↗</a>`
            ).join('')
          }</div>`
          : '');
    }
    function update() {
      const peer = peers[other.value];
      const pair = [ns, peer];
      root.querySelector('.pg-cap-sheet').innerHTML =
        `<div class="pg-cap-line"><span>Capability</span>${
          pair.map((f) => '<strong>' + title(f) + '</strong>').join('')
        }</div>` +
        items.map((item, i) => {
          if (group.value !== 'all' && item.group !== group.value) return '';
          const next = ns.cells[i].upcoming;
          return `<details><summary><span class="pg-cap-line"><span>${text(item.title)}</span>${
            pair.map((f) => kind(f.cells[i])).join('')
          }</span></summary>
     <div class="pg-proof"><strong>${text(item.question)}</strong><div>${
            pair.map((f) => `<section><strong>${title(f)}</strong>${fact(f.cells[i])}</section>`)
              .join('')
          }</div>` +
            (next
              ? `<aside><strong>Upcoming in NetScript ${text(next.version)} · Preview</strong>${
                fact(next)
              }</aside>`
              : '') +
            '</div></details>';
        }).join('');
    }
    root.addEventListener('change', update);
    update();
  }

  globalThis.renderNetScriptBench = mount;
  const node = document.getElementById('ns-matrix');
  if (node) {
    mount(
      node,
      JSON.parse(
        (document.getElementById('pg18-data') || document.getElementById('report')).textContent,
      ),
    );
  }
})();

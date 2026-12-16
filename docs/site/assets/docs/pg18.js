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
  const budgets = ['1', '2', '4'];
  const shortName = (c) =>
    ({
      'netscript-preview': 'NetScript 0.1.0 preview',
      'laravel-fpm': 'Laravel PHP-FPM',
      'laravel-octane': 'Laravel Octane',
      'dotnet-minimal': 'ASP.NET Core',
      'django-drf': 'Django REST',
      spring: 'Spring Boot',
    })[c.id] || c.label;
  const escape = (s) =>
    String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll(
      '"',
      '&quot;',
    );
  function layer(c, compact = false) {
    const label = compact ? c.dataLayer.split(/ \d|,| \(/)[0] : c.dataLayer;
    return '<span class="pg-layer" title="' + escape(c.dataLayer) + '">' + escape(label) +
      (c.driverOnly ? ' · No ORM' : '') + '</span>';
  }
  const trials = (c) => c.count + (c.count === 1 ? ' trial' : ' trials');
  const startup = (c) =>
    c.startupNote ? '<div class="pg-startup-note">' + escape(c.startupNote) + '</div>' : '';
  // Try labels against the actual typeface and container, with the selected stack
  // and NetScript first. A crowded label may be omitted. Its point never moves.
  function annotate(plane) {
    const w = plane.clientWidth, h = plane.clientHeight;
    const notes = [...plane.querySelectorAll('.pg-annotation')].map((label) => {
      const dot = label.previousElementSibling;
      return {
        label,
        x: w * parseFloat(dot.style.left) / 100,
        y: h * parseFloat(dot.style.bottom) / 100,
        width: label.offsetWidth,
        height: label.offsetHeight,
        priority: dot.classList.contains('pinned') ? 2 : dot.classList.contains('release') ? 1 : 0,
      };
    });
    const used = notes.map(({ x, y }) => [x - 10, y - 10, x + 10, y + 10]);
    for (
      const { label, x, y, width, height, priority } of notes.sort((a, b) =>
        b.priority - a.priority
      )
    ) {
      const gap = priority === 2 ? 15 : 11;
      const spot = [
        [x + gap, y - height / 2],
        [x - gap - width, y - height / 2],
        [x - width / 2, y + gap],
        [x - width / 2, y - gap - height],
        // In a cluster, try a diagonal for the selected point before hiding its label.
        ...(priority === 2
          ? [
            [x + gap, y + gap],
            [x - width - gap, y + gap],
            [x + gap, y - height - gap],
            [x - width - gap, y - height - gap],
          ]
          : []),
      ].find(([l, b]) =>
        l >= 0 && b >= 0 && l + width <= w && b + height <= h &&
        !used.some(([left, bottom, right, top]) =>
          l < right && l + width > left && b < top && b + height > bottom
        )
      );
      label.style.visibility = spot ? 'visible' : 'hidden';
      if (!spot) {
        // A hidden annotation still contributes to scroll width after a resize.
        label.style.left = label.style.bottom = '0';
        continue;
      }
      const [l, b] = spot;
      label.style.left = l + 'px';
      label.style.bottom = b + 'px';
      used.push([l - 6, b - 5, l + width + 6, b + height + 5]);
    }
  }
  function mount(root, report) {
    const state = {
      layout: 'graph',
      measure: 'pair',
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
    const annotatePlots = () => root.querySelectorAll('.pg-plane').forEach(annotate);
    const observer = new ResizeObserver(annotatePlots);
    observer.observe(root);
    document.fonts?.ready.then(annotatePlots);
    function refresh() {
      const { view, mode, cpu, variant } = state;
      const select = (c) => c.mode === mode;
      const groups = new Map();
      const released = report.cells.filter((c) => select(c) && c.variant === variant);
      const preview = variant === 'default' ? report.preview.filter(select) : [];
      for (const c of [...released, ...preview]) {
        const key = c.cohort + ' / ' + c.stage;
        if (!groups.has(key)) groups.set(key, new Map());
        const stacks = groups.get(key);
        if (!stacks.has(c.id)) stacks.set(c.id, { ...c, cpu, count: 0, values: {} });
        if (c.cpu === cpu) stacks.set(c.id, c);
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
      function pairedChart(items) {
        if (!items.length) return '';
        const unit = pair[0][2];
        const sizes = view === '4';
        const titles = view === '3' ? ['Cold', 'Warm'] : ['Application', 'Total'];
        // Released and experimental builds have independent scales.
        // Only startup draws the observed ranges, so only it needs the maximum endpoint.
        const max = Math.max(
          0,
          ...items.flatMap((c) =>
            pair.map(([k, , , d]) => (statFor(c, k)?.[view === '3' ? 2 : 0] ?? 0) / d)
          ),
        );
        const bound = axisMax(max);
        const scale = (n) => 100 * n / bound;
        const active = items.find((c) => c.id === state.focus) ||
          items.find((c) => c.count);
        if (!active) return '';
        const trialCount = (c) =>
          !c.count ? cpu + ' vCPU' : repeated(c) ? '30 starts each' : trials(c);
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
        const rows = items.filter((c) => c.count).map((c) => {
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
          const content = '<span class="pg-label">' + escape(shortName(c)) + layer(c, true) +
            '</span><span class="pg-instrument" aria-hidden="true">' + art + '</span>';
          if (items.length === 1) return '<div class="pg-range">' + content + '</div>';
          return '<button type="button" class="pg-range" data-pg="focus" value="' +
            escape(c.id) + '" aria-pressed="' + (active === c) + '" aria-label="' +
            escape(c.label + ', ' + c.dataLayer + ', ' + trialCount(c) + ', ' + show(c, false)) +
            '">' +
            content + '</button>';
        }).join('');
        const ruler = sizes ? '' : '<div class="pg-ruler" aria-hidden="true">' +
          [0, 1, 2, 3, 4].map((n) =>
            '<span style="left:' + n * 25 + '%">' + fmt(bound * n / 4, 3) + '</span>'
          ).join('') + '</div>';
        const hue = active.variant === 'preview' ? 'var(--pg-preview)' : 'var(--pg-accent)';
        return '<div class="pg-pairs" style="--active:' + hue + '">' +
          '<div class="pg-label"><span>' + escape(active.label) + layer(active) + '</span><small>' +
          trialCount(active) +
          '</small></div>' +
          (active.count
            ? '<div class="pg-values">' + show(active, true) + '</div>'
            : '<p>Not measured yet at ' + cpu + ' vCPU.</p>') +
          (view === '3' && active.count ? startup(active) : '') +
          '<div class="pg-board' + (sizes ? ' sizes' : '') + '">' +
          ruler + rows + '</div>' +
          (view === '3' ? items.filter((c) => c.count && c !== active).map(startup).join('') : '') +
          '</div>';
      }
      let nextId = 0;
      // Equal ratios occupy equal space on each axis. Keep the plot limits stable
      // across CPU selections, including when a peer only has a 1-vCPU result.
      function scatter(items, pool, active, uid) {
        const fields = [metrics[0][0], metrics[1][0]];
        const complete = (c) => fields.every((k) => c.values[k]?.[0] > 0);
        const samples = pool.filter(complete);
        if (!samples.length) return '';
        const axes = fields.map((key, i) => {
          const values = samples.map((c) => Math.log10(c.values[key][0]));
          const low = Math.floor(Math.min(...values) * 2) / 2;
          const high = Math.max(low + 1, Math.ceil(Math.max(...values) * 2) / 2);
          const at = (power) => 5 + 90 * (power - low) / (high - low);
          const ticks = [];
          for (let n = Math.floor(low); n <= high; n++) {
            for (const step of [1, 2, 5]) {
              const pos = at(n + Math.log10(step));
              if (pos < 4 || pos > 96) continue;
              const label = step * 10 ** n;
              ticks.push(
                '<span class="pg-tick' + (step === 1 ? ' major' : '') +
                  '" style="' + (i ? 'bottom' : 'left') + ':' + pos + '%"><span>' +
                  (label >= 1000 ? label / 1000 + 'k' : fmt(label, 3)) + '</span></span>',
              );
            }
          }
          return { ticks: ticks.join(''), pos: (c) => at(Math.log10(c.values[key][0])) };
        });
        const [x, y] = axes;
        const dots = items.filter(complete).map((c) => {
          const selected = c === active;
          const style = 'left:' + x.pos(c) + '%;bottom:' + y.pos(c) + '%';
          const guides = selected
            ? '<span class="pg-cross" style="width:' + x.pos(c) + '%;height:' + y.pos(c) +
              '%"><svg width="100%" height="100%"><defs><linearGradient id="' + uid +
              '" x1="0" x2="0" y1="0" y2="1"><stop stop-color="var(--series)" stop-opacity=".16"/>' +
              '<stop offset="1" stop-color="var(--series)" stop-opacity="0"/></linearGradient></defs>' +
              '<rect width="100%" height="100%" fill="url(#' + uid + ')"/></svg></span>'
            : '';
          return guides + '<span data-dot="' + escape(c.id) + '" class="pg-dot' +
            (selected ? ' pinned' : '') + (c.id === 'netscript' ? ' release' : '') +
            '" style="' + style + '"></span><span class="pg-annotation" data-for="' +
            escape(c.id) + '">' + escape(shortName(c).replace(/ \d.*$/, '')) + '</span>';
        });
        // The same choices are available by keyboard and on touch via the rows below.
        return '<div class="pg-scatter" aria-hidden="true">' +
          '<div class="pg-units"><span>p99 (ms)</span><span>Log scales</span></div>' +
          '<div class="pg-plane" data-group="' +
          escape([active.cohort, active.variant, active.stage].join('/')) +
          '"><div class="pg-horizontal">' + x.ticks +
          '</div><div class="pg-vertical">' + y.ticks + '</div>' + dots.join('') +
          '</div><div class="pg-axis-title">Correct responses per second</div></div>';
      }
      // Use separate scales for each measure. Split a series at every missing cell.
      function graphics(items) {
        if (!items.length) return '';
        if (view !== '0') return pairedChart(items);
        const { cohort, stage, variant: track } = items[0];
        const uid = 'ns-fill-' + (++nextId);
        const preview = track === 'preview';
        // Switching workloads keeps both axes fixed. Only the selected workload
        // supplies observations, even when the other has more measured cells.
        const domain = (preview ? report.preview : report.cells).filter((c) =>
          c.stage === stage && c.cohort === cohort && c.variant === track
        );
        const pool = domain.filter((c) => c.mode === mode);
        const overview = state.measure === 'pair';
        const series = items.map(({ id }) => {
          const a = pool.filter((c) => c.id === id);
          return {
            id,
            title: preview ? 'NetScript 0.1.0 preview' : a[0].label,
            rows: budgets.map((b) => a.find((c) => c.cpu === b)),
            color: preview
              ? 'var(--pg-preview)'
              : id === 'netscript'
              ? 'var(--pg-release)'
              : state.focus === id
              ? 'var(--pg-peer-1)'
              : 'var(--pg-peer)',
          };
        });
        if (!series.length) return '';
        const m = pair[Number(state.measure)] || pair[0];
        const [key, title, unit, d] = m;
        const value = (c) => c && statFor(c, key)?.[0] / d;
        const valid = (x) => Number.isFinite(x);
        const cap = Math.max(1e-6, ...domain.map(value).filter(valid));
        const ceiling = axisMax(cap);
        const x = [0, 100 / 3, 100], y = (n) => 100 - 100 * n / ceiling;
        const sel = budgets.indexOf(cpu);
        const active = series.find((s) => s.id === state.focus) ||
          series.find((s) => s.rows[sel]) || series[0];
        const point = value(active.rows[sel]);
        const chosen = active.rows[sel] || items.find((c) => c.id === active.id);
        const picker = preview
          ? escape(active.title)
          : '<select class="pg-picker" aria-label="Inspect a framework">' +
            items.map((c) =>
              '<option value="' + escape(c.id) + '"' + (chosen.id === c.id ? ' selected' : '') +
              '>' +
              escape(c.label) + (c.count ? '' : ' (not measured yet)') + '</option>'
            ).join('') + '</select>';
        const p99 = (c) => c?.values.p99MsAt64Connections;
        const unitValue = (n, u) => valid(n) ? '<b>' + fmt(n) + '</b> ' + u : 'Not measured';
        const heading = '<div class="pg-owner"><div>' + picker + layer(chosen) +
          '</div><span>' + (chosen.count ? trials(chosen) : '') + '</span></div>' +
          '<div class="pg-head"><div><span>' + title + '</span>' +
          '<div>' + (chosen.count ? unitValue(point, unit) : 'Not measured yet') + '</div></div>' +
          (key === 'throughput64Rps' && p99(chosen)
            ? '<div class="pg-latency"><span>p99 latency</span><div>' +
              unitValue(p99(chosen)[0], 'ms') + '</div></div>'
            : '<span>' + cpu + ' vCPU</span>') +
          '</div>';
        const badge = [['pair', 'Overview'], [0, 'req/s'], [1, 'p99'], [2, 'Peak RAM']];
        const summary = items.filter((c) => c.count).map((c) => {
          const a = series.find((s) => s.id === c.id);
          const reading = ([id, , u, div, dp]) => {
            const stat = c.values[id];
            if (!stat) return '<span class="pg-null">Not measured</span>';
            return '<span class="pg-amount">' + fmt(stat[0] / div, dp) + ' ' + u +
              (c.count > 1
                ? '<small>' + fmt(stat[1] / div, dp) + ' – ' +
                  fmt(stat[2] / div, dp) + '</small>'
                : '') +
              '</span>';
          };
          const name = '<span class="pg-identity">' + escape(shortName(c)) + layer(c, true) +
            '</span>';
          const detail = '<span class="pg-trials">' + trials(c) + '</span>';
          const label = name + detail + reading(m) +
            (key === 'throughput64Rps'
              ? '<span class="pg-percentile">p99 ' + reading(metrics[1]) + '</span>'
              : '');
          if (preview) return '<div class="pg-series pg-solo">' + label + '</div>';
          return '<button class="pg-series" style="--series:' + a.color +
            '" type="button" aria-pressed="' + (a === active) + '" data-pg="focus" value="' +
            escape(a.id) + '">' + label + '</button>';
        }).join('');
        const choicesBar = preview ? '' : choices('measure', 'Plot', badge);
        if (overview && preview) {
          return '<div class="pg-keys" style="--series:' + active.color + '">' + summary + '</div>';
        }
        const panel = (plot) =>
          '<div class="pg-graph" style="--series:' + active.color + '">' +
          choicesBar + '<div class="pg-visual"><div class="pg-figure">' + heading +
          plot + '</div><div class="pg-keys">' + summary + '</div></div></div>';
        if (overview) return panel(scatter(items, domain, chosen, uid));
        const ticks = Array.from(
          { length: 5 },
          (_, i) =>
            '<div class="pg-grid" style="top:' + i * 25 + '%"><span>' +
            fmt(ceiling * (1 - i / 4), ceiling < 10 ? 2 : 1) + '</span></div>',
        ).join('');
        const figures = [], symbols = [];
        for (const a of series) {
          const muted = a !== active && a.id !== 'netscript';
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
                '<path opacity="' + (muted ? '.3' : '1') +
                  '" vector-effect="non-scaling-stroke" d="' + edge + '" fill="none" stroke="' +
                  a.color + '" stroke-width="' + (a === active ? 2.6 : 1.6) + '"/>',
              );
            }
            symbols.push(
              '<i class="pg-node ' + (a === active && j === sel ? 'pinned' : '') +
                '" style="--series:' + a.color + ';opacity:' + (muted ? '.5' : '1') + ';left:' +
                x[j] + '%;top:' + y(v) + '%"></i>',
            );
          }
        }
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
        return panel('<div class="pg-chart">' + plot + '</div>');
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
        function fixedLoads(readings) {
          const explanations = {
            'latency-limit': 'Over the limit. More than 1% of responses took over 100 ms.',
            failed: 'The run failed the checks at this rate.',
            invalid: 'The measurement at this rate was invalid.',
          };
          return [50, 200].map((n) => {
            const reason = explanations[c.issues?.[n]];
            const title = n + ' requests/s';
            return reason
              ? '<div><h4>' + title + '</h4><p class="pg-caution">' + reason + '</p></div>'
              : block(title, readings(n));
          }).join('');
        }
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
              fixedLoads((n) =>
                read('p50MsAt' + n + 'Rps', 'Median latency') +
                read('p99MsAt' + n + 'Rps', 'p99 latency') +
                (n === 200 && mode === 'batteries'
                  ? read('cacheHitRatioAt200Rps', 'Cache hits', '%', .01, 1)
                  : '')
              );
          case '1':
            return fixedLoads((n) =>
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
              ) => read('cpuMsPerRequestAt' + n + 'Rps.' + k, t, 'ms/req', 1, 3)).join('')
            ) +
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
      function group(key, stacks) {
        const all = [...stacks.values()];
        const rows = all.filter((c) => c.variant !== 'preview');
        const upcoming = all.filter((c) => c.variant === 'preview');
        const bounds = pair.map(([id]) =>
          Math.max(0, ...rows.map((c) => statFor(c, id)?.[2] ?? 0))
        );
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
            '</strong> <small>' + unit + '</small>' +
            (c.variant === 'preview' ? '' : '<div aria-hidden="true" class="pg-track ' +
              shape + '" style="--at:' + rate(med) + '%;--lo:' + rate(lo) + '%;--span:' +
              (rate(hi) - rate(lo)) + '%"><i></i><b></b></div>') +
            ((repeated(c) || c.count > 1)
              ? '<span>' + fmt(lo / d, p) + ' – ' + fmt(hi / d, p) + '</span>'
              : '') +
            '</div>';
        };
        const row = (c) => {
          const trial = repeated(c) ? '30 starts' : trials(c);
          return '<details class="pg-detail"><summary><div class="pg-row" data-build="' +
            (c.id === 'netscript' ? 'current' : c.variant === 'preview' ? 'preview' : 'peer') +
            '"><div class="pg-build"><span><strong>' + escape(c.label) +
            '</strong>' + layer(c) + '</span><small>' + trial + '</small></div>' +
            pair.map((_, i) => values(c, i)).join('') + '</div>' +
            (view === '3' ? startup(c) : '') + '</summary><div class="pg-notes">' +
            inspection(c) + '</div></details>';
        };
        const grid = state.layout === 'graph';
        const top = '<div class="pg-legend"><span>Implementation</span>' +
          pair.map(([, t], i) =>
            '<span>' + (view === '0' ? ['Responses/s', 'p99, ms', 'Peak MiB'][i] : t) + '</span>'
          ).join('') + '</div>';
        const held = (c) => c.count && c.retesting && view !== '3' && view !== '4';
        function track(entries) {
          const items = entries.filter((c) => !held(c));
          const retesting = entries.filter(held).map((c) =>
            '<div class="pg-retest"><strong>' + escape(c.label) + '</strong>' + layer(c) +
            '<span>Being re-measured' +
            (c.id === 'spring' && c.cohort === 'cohort-20261215T2003'
              ? '. The JVM was still warming up after 60 seconds.'
              : '.') +
            '</span></div>'
          ).join('');
          const pending = items.filter((c) => !c.count);
          const observed = items.filter((c) => c.count);
          const missing = pending.length
            ? '<div class="pg-pending"><strong>Not measured yet at ' + cpu + ' vCPU</strong><div>' +
              pending.map((c) => '<span>' + escape(shortName(c)) + layer(c, true) + '</span>').join(
                '',
              ) +
              '</div></div>'
            : '';
          return (grid ? graphics(items) : observed.map(row).join('')) + retesting + missing;
        }
        const runs = all.filter((c) => c.count && !held(c));
        const extra = runs.filter((c) => c.count > 1);
        const note = runs.some(repeated)
          ? 'Repeated startup tests show the median and range of 30 starts. Other rows show the run count.'
          : extra.length === 0
          ? 'Single runs at ' + cpu + ' vCPU.'
          : extra.length === 1 && runs.length > 1
          ? 'Single runs except for ' + escape(extra[0].label) + ' (' + extra[0].count + ' runs).'
          : 'Ranges show the minimum and maximum across trials.';
        return '<section class="pg-cohort"><div class="pg-sub"><strong>' + views[view][1] +
          '</strong><span>' +
          escape(all[0].stage === 'screening' ? 'Exploratory' : 'Confirmation') + ' / ' +
          escape(variant) + '</span></div>' +
          (all[0].stage === 'screening'
            ? '<p class="pg-caution">' + note + ' Results include the data layer shown.' +
              (cpu === '4' ? ' Four vCPUs share two physical cores.' : '') + '</p>'
            : '') +
          (grid ? '' : top) + track(rows) +
          (upcoming.length
            ? '<div class="pg-preview">Upcoming in 0.1.0 <span>(RFC 0019 + oRPC v2 + Hono spike — preview, not shipped yet)</span></div>' +
              track(upcoming)
            : '') +
          '<div class="pg-foot">' + escape(key.split(' / ')[0]) + ' · ' +
          escape(report.generatedAt.slice(0, 16).replace('T', ' ')) + ' UTC</div></section>';
      }
      root.querySelector('.pg-result').innerHTML =
        [...groups].map(([key, rows]) => group(key, rows)).join('') ||
        '<p>Not measured for this configuration.</p>';
      annotatePlots();
    }
    root.addEventListener('change', (e) => {
      if (!e.target.matches('.pg-picker')) return;
      const slot = [...root.querySelectorAll('.pg-picker')].indexOf(e.target);
      state.focus = e.target.value;
      refresh();
      root.querySelectorAll('.pg-picker')[slot]?.focus({ preventScroll: true });
    });
    root.addEventListener('click', (e) => {
      const plot = e.target.closest('.pg-plane');
      if (plot) {
        let nearest = e.target.dataset.for, distance = nearest ? 0 : 24;
        for (const dot of plot.querySelectorAll('[data-dot]')) {
          const box = dot.getBoundingClientRect();
          const d = Math.hypot(
            box.x + box.width / 2 - e.clientX,
            box.y + box.height / 2 - e.clientY,
          );
          if (d < distance) {
            nearest = dot.dataset.dot;
            distance = d;
          }
        }
        if (nearest && state.focus !== nearest) {
          state.focus = nearest;
          refresh();
        }
        return;
      }
      const b = e.target.closest('button[data-pg]');
      if (!b) return;
      const { pg } = b.dataset;
      const animate = pg === 'mode' && state.mode !== b.value &&
        matchMedia('(prefers-reduced-motion: no-preference)').matches;
      const previous = animate ? [...root.querySelectorAll('.pg-plane')] : [];
      state[pg] = b.value;
      const restore = root.querySelector('.pg-result').contains(b);
      const nextFocus = [...root.querySelectorAll('[data-pg="' + pg + '"]')].indexOf(b);
      refresh();
      if (previous.length) {
        for (const next of root.querySelectorAll('.pg-plane')) {
          const old = previous.find((p) => p.dataset.group === next.dataset.group);
          if (!old) continue;
          const starts = new Map(
            [...old.querySelectorAll('[data-dot]')].map((
              dot,
            ) => [dot.dataset.dot, { left: dot.style.left, bottom: dot.style.bottom }]),
          );
          for (const dot of next.querySelectorAll('[data-dot]')) {
            const from = starts.get(dot.dataset.dot);
            if (from) dot.animate([from, {}], { duration: 360, easing: 'ease-in-out' });
          }
          for (const mark of next.querySelectorAll('.pg-annotation,.pg-cross')) {
            mark.animate([{ opacity: 0 }, { opacity: 1 }], {
              delay: 300,
              duration: 160,
              fill: 'backwards',
            });
          }
        }
      }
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

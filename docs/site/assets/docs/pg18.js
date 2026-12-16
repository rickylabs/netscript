// Shared by the manual, the tour and its standalone export. Never rank screening runs.
(() => {
  const mib = 1024 ** 2;
  const metrics = [
    ['throughput64Rps', 'Correct responses', 'req/s', 1, 1],
    ['p99MsAt64Connections', '99th percentile', 'ms', 1, 1],
    ['cpuMsPerRequestAt50Rps.deployment', 'Application CPU', 'ms/req', 1, 3],
    ['cpuMsPerRequestAt50Rps.total', 'Total CPU', 'ms/req', 1, 3],
    ['equal50', '50 req/s', 'passed', 1, 0],
    ['equal200', '200 req/s', 'passed', 1, 0],
    ['coldReadyMs', 'Cold start', 'ms', 1, 1],
    ['warmReadyMs', 'Warm start', 'ms', 1, 1],
    ['imageBytes.deployment', 'Application image', 'MiB', mib, 1],
    ['imageBytes.total', 'All images', 'MiB', mib, 1],
  ];
  const views = [
    ['Traffic', '64 concurrent connections'],
    ['CPU time', '50 requests per second'],
    ['Fixed rates', 'Fixed-rate checks'],
    ['Startup', 'Time to first database response'],
    ['Images', 'Container size'],
  ];
  const fmt = (n, p = 1) => n.toLocaleString('en-US', { maximumFractionDigits: p });
  const budgets = ['1', '2', '4'];
  const shortName = (c) =>
    ({
      'netscript-preview': 'NetScript Next',
      'laravel-fpm': 'Laravel PHP-FPM',
      'laravel-octane': 'Laravel Octane',
      'dotnet-minimal': 'ASP.NET Core',
      'django-drf': 'Django REST',
      spring: 'Spring Boot',
    })[c.id] || c.label;
  const buildName = (c) => c.variant === 'preview' ? 'NetScript Next (preview)' : c.label;
  const withRuntime = (c, label) => label + (c.runtime ? ' (' + c.runtime + ')' : '');
  const previewKey =
    '<div class="pg-preview"><strong>NetScript Next</strong> <span>Upcoming in 0.1.0 (RFC 0019 + oRPC v2 + Hono spike — preview, not shipped yet)</span></div>';
  const escape = (s) =>
    String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll(
      '"',
      '&quot;',
    );
  function layer(c, compact = false, showRuntime = true) {
    const label = compact ? c.dataLayer.split(/ \d|,| \(/)[0] : c.dataLayer;
    return '<span class="pg-layer" title="' + escape(c.dataLayer) + '">' + escape(label) +
      (showRuntime && c.runtime ? ' · ' + escape(c.runtime) : '') +
      (c.driverOnly ? ' · Plain SQL' : '') +
      (compact && c.variant === 'preview' ? ' · Preview' : '') + '</span>';
  }
  const trials = (c) => c.count + (c.count === 1 ? ' run' : ' runs');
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
        priority: dot.classList.contains('pinned') ? 2 : dot.matches('.release,.preview') ? 1 : 0,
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
        // Keep the selection and both NetScript labels readable in a cluster.
        ...(priority > 0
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
  function sourcePanel(apps, chart, breakdown, control) {
    if (!apps.length) return '<p>No source counts for this data layer.</p>';
    const categories = ['Application', 'Config', 'Build', 'Scaffold'];
    const legend = categories.map((name, i) =>
      '<span class="pg-kind pg-k' + i + '"' +
      (i && !breakdown ? ' hidden' : '') + '>' + name + '</span>'
    ).join('');
    // All rows and both views keep the same zero and ceiling. The label
    // and the length are derived from exactly the same visible segments.
    const sum = (values) => values.reduce((a, b) => a + b, 0);
    const max = 100 * Math.ceil(Math.max(...apps.map((c) => sum(c.lines))) / 100);
    const ticks = [0, .25, .5, .75, 1].map((fraction) => '<span>' + fmt(max * fraction) + '</span>')
      .join('');
    const rows = apps.map((c) => {
      const title = escape(
        withRuntime(c, c.variant === 'preview' ? 'NetScript Next' : buildName(c)),
      );
      const key = c.variant === 'preview' ? 'preview' : c.id === 'netscript' ? 'current' : 'peer';
      const identity = '<span class="pg-project">' + title + '</span>';
      const stats = categories.map((name, i) =>
        '<div><dt class="pg-kind pg-k' + i + '">' + name + '</dt><dd>' + fmt(c.lines[i]) +
        '</dd></div>'
      ).join('');
      const detail = '<dl>' + stats + '<div><dt>Source tokens</dt><dd>' + fmt(c.tokens) +
        '</dd></div></dl>';
      const visible = breakdown ? c.lines : c.lines.slice(0, 1);
      const segments = visible.map((n, i) =>
        '<i class="pg-k' + i + '" style="width:' + (100 * n / max) + '%"></i>'
      ).join('');
      const bars = '<span class="pg-strip" aria-hidden="true">' + segments + '</span>';
      const count = '<span class="pg-lines">' + fmt(sum(visible)) +
        (breakdown ? ' <small>total lines</small></span>' : ' <small>app lines</small></span>');
      return chart
        ? '<details data-source="' + key + '" data-app="' + escape(c.id) + '"><summary>' +
          identity + bars + count + '</summary>' +
          detail +
          (c.prisma ? '<small>Prisma schema included. Generated client excluded.</small>' : '') +
          '</details>'
        : '<div data-source="' + key + '">' + identity + detail + '</div>';
    }).join('');
    return '<section class="pg-source"><div class="pg-sub"><strong>Full application source</strong><span>Lines of code</span></div>' +
      '<p>Application lines include any ORM schema. We count configuration, build scripts and scaffold files separately.</p>' +
      (apps.some((c) => c.variant === 'preview') ? previewKey : '') +
      (chart
        ? '<div class="pg-controls">' + control + '<small>0 – ' + fmt(max) + ' lines</small></div>'
        : '') +
      (chart
        ? '<div class="pg-source-key">' + legend + '</div>' +
          '<div class="pg-source-axis" aria-hidden="true"><div>' + ticks + '</div></div>'
        : '') +
      '<div class="' + (chart ? 'pg-source-chart' : 'pg-source-list') + '">' + rows + '</div>' +
      '<p class="pg-caution">One author wrote the apps. Counts exclude blank lines, comments, generated code and tuning. Lines wrap at 100 columns. The token count measures source code.</p></section>';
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
      access: 'orm',
      scope: 'app',
      sample: 'selected',
    };
    const hasSource = !!report.source?.length;
    const dataAccess = report.cells.some((c) => c.driverOnly) ||
      report.source?.some((c) => c.driverOnly);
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
      (dataAccess ? choices('access', 'Data access', [['orm', 'ORM'], ['sql', 'Plain SQL']]) : '') +
      '</div><p class="pg-description"></p>' +
      '<div class="pg-controls">' +
      choices(
        'view',
        'Metric',
        views.map(([title], i) => [i, title]).concat(hasSource ? [['code', 'Code']] : []),
      ) +
      choices('cpu', 'CPU budget', [1, 2, 4].map((n) => [n, n + ' vCPU'])) + '</div>' +
      '<div class="pg-result" aria-live="polite"></div><details><summary>Test conditions</summary><p>The NetScript project wrote and ran these tests on one shared AMD Ryzen 7 255 with PostgreSQL 18. Four vCPUs share two physical cores. Application figures include workers. Totals include Redis, PostgreSQL and the telemetry collector where used.</p><p>Best of two selects the run with more correct responses per second at 64 connections and keeps its matching p99. Median uses the midpoint of the two runs for each metric. Ranges span both runs. A missing value means the step was unavailable or failed its checks. The separate 30-start experiment always shows the median and range.</p><p>This exploratory screening covers NetScript 0.0.11 and a separate preview. It does not measure 0.0.12 or establish an SLO. Each result includes its data layer. Spring Boot warmed up for five minutes. We excluded the earlier one-minute trials and the first NetScript run in each cell.</p><p>The test at 64 connections has no latency limit. An infrastructure limit means the database and supporting services used over 85% of their shared CPU budget. Capacity is the highest passing scheduled rate with at most 1% of responses over 100 ms. The latency limit also applies to the 50 and 200 requests/s tests.</p><p>Protocol ' +
      escape(report.protocol) + ' / <time>' + escape(report.generatedAt) + '</time></p></details>';
    const annotatePlots = () => root.querySelectorAll('.pg-plane').forEach(annotate);
    const observer = new ResizeObserver(annotatePlots);
    observer.observe(root);
    document.fonts?.ready.then(annotatePlots);
    function refresh() {
      const { view, mode, cpu, variant } = state;
      const groups = new Map();
      const sql = state.access === 'sql';
      const code = view === 'code';
      root.dataset.code = String(code);
      root.dataset.mode = mode;
      root.querySelectorAll('[data-pg]').forEach((b) =>
        b.setAttribute('aria-pressed', String(state[b.dataset.pg] === b.value))
      );
      root.querySelector('.pg-description').textContent = mode === 'raw'
        ? 'List, read, create, edit and delete posts in PostgreSQL.'
        : 'The same routes with validation, role checks, rate limits, caching, durable writes and tracing.';
      if (code) {
        const expanded = new Set(
          [...root.querySelectorAll('[data-app][open]')].map((item) => item.dataset.app),
        );
        root.querySelector('.pg-result').innerHTML = sourcePanel(
          report.source.filter((c) => c.driverOnly === sql),
          state.layout === 'graph',
          state.scope === 'all',
          choices('scope', 'Line count', [['app', 'Application'], ['all', 'Breakdown']]),
        );
        for (const item of root.querySelectorAll('[data-app]')) {
          if (expanded.has(item.dataset.app)) item.open = true;
        }
        return;
      }
      // Next has its own source and identity. Only overlay it on default builds.
      const observations = report.cells.filter((c) =>
        c.variant === variant && c.driverOnly === sql
      );
      if (!sql && variant === 'default') observations.push(...(report.preview ?? []));
      if (state.sample === 'selected') {
        for (const [i, cell] of observations.entries()) {
          if (!cell.selected) continue;
          const values = { ...cell.values };
          for (const [key, value] of Object.entries(cell.selected)) {
            const [, lo, hi] = values[key];
            values[key] = [value, lo, hi];
          }
          observations[i] = { ...cell, values };
        }
      }
      for (const c of observations) {
        if (c.mode !== mode) continue;
        const key = c.cohort + ' / ' + c.stage;
        if (!groups.has(key)) groups.set(key, new Map());
        const stacks = groups.get(key);
        if (!stacks.has(c.id)) {
          // A series can span budgets. Measurements and flags belong to one budget only.
          const { id, variant, label, runtime, dataLayer, driverOnly, cohort, stage } = c;
          stacks.set(id, {
            id, variant, label, runtime, dataLayer, driverOnly, cohort, stage, mode, cpu,
            count: 0, values: {},
          });
        }
        if (c.cpu === cpu) stacks.set(c.id, c);
      }
      const fixed = view === '2';
      function outcomes(c, kind) {
        // The verified audit stores exceptions, including missed and unsent requests.
        if (!c.count || !c.runs) return [];
        return c.runs.map((run) => !run.steps.some((s) => s.kind === kind && !s.passed));
      }
      function statFor(c, id) {
        if (fixed) {
          const checks = outcomes(c, id);
          return checks.length ? [checks.filter(Boolean).length, 0, checks.length] : undefined;
        }
        return view === '3' && c.values['starts.coldMs'] && c.values['starts.warmMs']
          ? c.values[id === 'coldReadyMs' ? 'starts.coldMs' : 'starts.warmMs']
          : c.values[id];
      }
      const repeated = (c) =>
        view === '3' && c.values['starts.coldMs'] && c.values['starts.warmMs'];
      const pair = view === '0'
        ? [metrics[0], metrics[1]]
        : metrics.slice(2 * Number(view), 2 * Number(view) + 2);
      root.dataset.traffic = String(view === '0');
      root.dataset.layout = state.layout;
      function axisMax(n) {
        const order = 10 ** Math.floor(Math.log10(Math.max(1e-6, n) / 4));
        return 4 * order * [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10]
          .find((s) => 4 * s * order >= n);
      }
      const flagText = (flags) => [...new Set(flags)].map((flag) =>
        flag === 'infra-limited' ? 'Infrastructure limit' : 'Busy load generator'
      ).join(' · ');
      function stepText(step) {
        const detail = [
          step.passed ? 'Passed' : 'Missed',
          step.overPct != null && fmt(step.overPct) + '% over 100 ms',
          step.timeouts && fmt(step.timeouts) + ' timeouts',
          step.unsent && fmt(step.unsent) + ' requests never sent',
          step.backlog && fmt(step.backlog.events) + ' events pending after ' +
            fmt(step.backlog.elapsedMs) + ' ms',
          step.unreconciled && 'Writes did not reconcile',
          flagText(step.flags),
        ];
        return fmt(step.rate) + ' req/s · ' + detail.filter(Boolean).join(' · ');
      }
      function evidence(c, expanded = false) {
        if (!c.count || !c.runs?.length) return '';
        const rows = c.runs.map((run, i) => {
          const warm = flagText(run.warmupFlags.flat());
          const notes = [
            flagText(run.flags) && '64 connections · ' + flagText(run.flags),
            warm && run.warmupSec + ' s warm-up · ' + warm,
            ...run.steps.filter(s => s.kind !== 'capacity').map(stepText),
          ].filter(Boolean);
          const probes = run.steps.filter(s => s.kind === 'capacity');
          const [pass, miss] = run.capacity;
          return '<div class="pg-observation"><div class="pg-observation-line"><span>Run ' +
            (i + 1) + (run.selected ? '<em>Best of two</em>' : '') + '</span><span>' +
            fmt(run.rps, 2) + '</span><span>' + fmt(run.p99, 3) + '</span></div>' +
            notes.map(n => '<div class="pg-exception">' + escape(n) + '</div>').join('') +
            '<details class="pg-probes"><summary>Capacity (req/s) · ' + fmt(pass) +
            ' passed / ' + fmt(miss) + ' missed</summary>' +
            probes.map(s => '<div>' + escape(stepText(s)) + '</div>').join('') +
            '</details></div>';
        }).join('');
        return '<details class="pg-evidence"' + (expanded ? ' open' : '') +
          '><summary>Both runs and probe results</summary>' +
          '<div class="pg-observation-line"><span>64 clients</span><span>req/s</span><span>p99 (ms)</span></div>' +
          rows + '</details>';
      }
      function markers(c, kind, title) {
        const checks = outcomes(c, kind);
        const results = checks.map((pass, i) => 'run ' + (i + 1) + (pass ? ' passed' : ' missed'));
        return '<span class="pg-marks" role="img" aria-label="' + title + ', ' +
          results.join(', ') + '">' + checks.map((pass, i) =>
          '<span class="' + (pass ? 'pg-pass' : 'pg-miss') + '" title="Run ' + (i + 1) +
          (pass ? ' passed' : ' missed') + '">' + (pass ? '✓' : '×') + '</span>'
        ).join('') + '</span>';
      }
      function rateBoard(items) {
        if (!items.length) return '';
        const active = items.find(c => c.id === state.focus) || items[0];
        const rows = items.map((c) =>
          '<button type="button" class="pg-range" data-pg="focus" value="' + escape(c.id) +
          '" aria-pressed="' + (c === active) + '"><span class="pg-label">' +
          escape(shortName(c)) + layer(c, true) + '</span>' +
          pair.map(([key, label]) => markers(c, key, label)).join('') + '</button>'
        ).join('');
        return '<div class="pg-pairs" style="--active:var(--pg-accent)"><div class="pg-label"><span>' +
          escape(buildName(active)) + layer(active) + '</span></div>' + evidence(active, true) +
          '<div class="pg-board pg-rates"><div class="pg-rate-head"><span>Run order</span>' +
          '<span>50 req/s</span><span>200 req/s</span></div>' + rows + '</div></div>';
      }
      function pairedChart(items) {
        if (!items.length) return '';
        const unit = pair[0][2];
        const sizes = view === '4';
        const titles = view === '3' ? ['Cold', 'Warm'] : ['Application', 'Total'];
        // Keep the same scale when switching between the selected run and median.
        const max = Math.max(
          0,
          ...items.flatMap((c) => pair.map(([k, , , d]) => (statFor(c, k)?.[2] ?? 0) / d)),
        );
        const bound = axisMax(max);
        const scale = (n) => 100 * n / bound;
        const active = items.find((c) => c.id === state.focus && c.count) ||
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
          return '<button type="button" class="pg-range" data-pg="focus" value="' +
            escape(c.id) + '" aria-pressed="' + (active === c) + '" aria-label="' +
            escape(
              buildName(c) + ', ' + c.dataLayer + ', ' + trialCount(c) + ', ' + show(c, false),
            ) +
            '">' +
            content + '</button>';
        }).join('');
        const ruler = sizes ? '' : '<div class="pg-ruler" aria-hidden="true">' +
          [0, 1, 2, 3, 4].map((n) =>
            '<span style="left:' + n * 25 + '%">' + fmt(bound * n / 4, 3) + '</span>'
          ).join('') + '</div>';
        const hue = active.variant === 'preview' ? 'var(--pg-preview)' : 'var(--pg-accent)';
        return '<div class="pg-pairs" style="--active:' + hue + '">' +
          '<div class="pg-label"><span>' + escape(buildName(active)) + layer(active) +
          '</span><small>' +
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
          const values = samples.flatMap((c) => c.values[key].filter((v) => v > 0).map(Math.log10));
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
            (c.variant === 'preview' ? ' preview' : '') +
            '" style="' + style + '"></span><span class="pg-annotation" data-for="' +
            escape(c.id) + '">' + escape(withRuntime(c, shortName(c).replace(/ \d.*$/, ''))) +
            '</span>';
        });
        // The same choices are available by keyboard and on touch via the rows below.
        return '<div class="pg-scatter" aria-hidden="true">' +
          '<div class="pg-units"><span>p99 (ms)</span><span>Log scales</span></div>' +
          '<div class="pg-plane" data-group="' +
          escape([active.cohort, variant, active.stage].join('/')) +
          '"><div class="pg-horizontal">' + x.ticks +
          '</div><div class="pg-vertical">' + y.ticks + '</div>' + dots.join('') +
          '</div><div class="pg-axis-title">Correct responses per second</div></div>';
      }
      // Use separate scales for each measure. Split a series at every missing cell.
      function graphics(items) {
        if (!items.length) return '';
        if (fixed) return rateBoard(items.filter((c) => c.count && c.runs?.length));
        if (view !== '0') return pairedChart(items);
        const { cohort, stage } = items[0];
        const uid = 'ns-fill-' + (++nextId);
        // Switching workloads keeps both axes fixed. Only the selected workload
        // supplies observations, even when the other has more measured cells.
        const domain = observations.filter((c) => c.stage === stage && c.cohort === cohort);
        const pool = domain.filter((c) => c.mode === mode);
        const overview = state.measure === 'pair';
        const series = items.map(({ id, variant }) => {
          const a = pool.filter((c) => c.id === id);
          const preview = variant === 'preview';
          return {
            id,
            preview,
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
        const cap = Math.max(1e-6, ...domain.map((c) => statFor(c, key)?.[2] / d).filter(valid));
        const ceiling = axisMax(cap);
        const x = [0, 100 / 3, 100], y = (n) => 100 - 100 * n / ceiling;
        const sel = budgets.indexOf(cpu);
        const active = series.find((s) => s.id === state.focus && (s.rows[sel] || !overview)) ||
          series.find((s) => s.rows[sel]) || series[0];
        const point = value(active.rows[sel]);
        const chosen = active.rows[sel] || items.find((c) => c.id === active.id);
        const picker = '<select class="pg-picker" aria-label="Inspect a framework">' +
          items.filter((c) => !overview || c.count).map((c) =>
            '<option value="' + escape(c.id) + '"' + (chosen.id === c.id ? ' selected' : '') +
            '>' +
            escape(withRuntime(c, buildName(c))) + '</option>'
          ).join('') + '</select>';
        const p99 = (c) => c?.values.p99MsAt64Connections;
        const unitValue = (n, u) => valid(n) ? '<b>' + fmt(n) + '</b> ' + u : 'Not measured';
        const range = (stat, divisor = 1) =>
          stat && chosen.count > 1
            ? '<small class="pg-interval">' + fmt(stat[1] / divisor) + ' – ' +
              fmt(stat[2] / divisor) + '</small>'
            : '';
        const heading = '<div class="pg-owner"><div>' + picker + layer(chosen, false, false) +
          '</div><span>' + (chosen.count ? trials(chosen) : '') + '</span></div>' +
          '<div class="pg-head"><div><span>' + title + '</span>' +
          '<div>' + (chosen.count ? unitValue(point, unit) : 'Pending') + '</div>' +
          range(chosen.values[key], d) + '</div>' +
          (key === 'throughput64Rps' && p99(chosen)
            ? '<div class="pg-latency"><span>p99 latency</span><div>' +
              unitValue(p99(chosen)[0], 'ms') + '</div>' + range(p99(chosen)) + '</div>'
            : '<span>' + cpu + ' vCPU</span>') +
          '</div>';
        const capacity = chosen.values.capacityRps;
        const limit = overview && chosen.count && capacity
          ? '<div class="pg-limit"><span>Capacity at p99 ≤ 100 ms</span><span>' + fmt(capacity[0]) +
            ' req/s' +
            range(capacity) + '</span></div>'
          : '';
        const badge = [['pair', 'Overview'], [0, 'req/s'], [1, 'p99']];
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
          return '<button class="pg-series" style="--series:' + a.color +
            '" type="button" aria-pressed="' + (a === active) + '" data-pg="focus" value="' +
            escape(a.id) + '">' + label + '</button>';
        }).join('');
        const choicesBar = choices('measure', 'Plot', badge);
        const panel = (plot) =>
          '<div class="pg-graph" style="--series:' + active.color + '">' +
          choicesBar + '<div class="pg-visual"><div class="pg-figure">' + heading +
          plot + limit + evidence(chosen) + '</div><div class="pg-keys">' + summary + '</div></div></div>';
        if (overview) return panel(scatter(items, domain, chosen, uid));
        const ticks = Array.from(
          { length: 5 },
          (_, i) =>
            '<div class="pg-grid" style="top:' + i * 25 + '%"><span>' +
            fmt(ceiling * (1 - i / 4), ceiling < 10 ? 2 : 1) + '</span></div>',
        ).join('');
        const figures = [], symbols = [];
        for (const a of series) {
          const muted = a !== active && a.id !== 'netscript' && !a.preview;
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
                '<path ' + (a.preview ? 'stroke-dasharray="6 4" ' : '') +
                  'opacity="' + (muted ? '.3' : '1') +
                  '" vector-effect="non-scaling-stroke" d="' + edge + '" fill="none" stroke="' +
                  a.color + '" stroke-width="' + (a === active ? 2.6 : 1.6) + '"/>',
              );
            }
            symbols.push(
              '<i class="pg-node' + (a.preview ? ' preview' : '') +
                (a === active && j === sel ? ' pinned' : '') +
                '" style="--series:' + a.color + ';opacity:' + (muted ? '.5' : '1') + ';left:' +
                x[j] + '%;top:' + y(v) + '%"></i>',
            );
          }
        }
        const plot = '<div class="pg-area">' + ticks +
          '<svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none"><defs><linearGradient id="' + uid +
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
            failed: 'The run missed a fixed-rate requirement.',
            invalid: 'The measurement at this rate was invalid.',
          };
          return [50, 200].map((n) => {
            const failed = c.failures?.[n];
            const unsent = c.runs?.some((r) => r.steps.some((s) => s.kind === 'equal' + n && s.unsent));
            const reason = (failed ? failed + ' of ' + c.count + ' runs missed the target. ' : '') +
              (unsent ? 'The load generator could not send every request.' : explanations[c.issues?.[n]] || '');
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
              block(
                'Capacity at p99 ≤ 100 ms',
                read('capacityRps', 'Passing rate', 'req/s', 1, 1),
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
            return fixedLoads(n => read('p99MsAt' + n + 'Rps', 'p99 latency'));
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
        const all = [...stacks.values()].sort((a, b) =>
          buildName(a).localeCompare(buildName(b), 'en')
        );
        const bounds = pair.map(([id]) => Math.max(0, ...all.map((c) => statFor(c, id)?.[2] ?? 0)));
        // Traffic pairs two different units. All other numeric pairs share a zero and scale.
        if (pair[0][2] === pair[1][2]) bounds.fill(Math.max(...bounds));
        const values = (c, i) => {
          const [id, title, unit, d, p] = pair[i];
          const stat = statFor(c, id);
          if (!stat) return '<div class="pg-null">Not measured</div>';
          if (fixed) return '<div class="pg-reading"><strong>' + stat[0] +
            ' / ' + stat[2] + '</strong> ' + title + markers(c, id, title) + '</div>';
          const [med, lo, hi] = stat;
          const rate = (x) => bounds[i] ? 100 * x / bounds[i] : 0;
          const shape = view === '0'
            ? ['bar', 'point'][i]
            : ['', 'point', 'bar', 'point', 'bar', 'point'][view];
          return '<div class="pg-reading" aria-label="' + title + '"><strong>' + fmt(med / d, p) +
            '</strong> <small>' + unit + '</small>' +
            '<div aria-hidden="true" class="pg-track ' +
            shape + '" style="--at:' + rate(med) + '%;--lo:' + rate(lo) + '%;--span:' +
            (rate(hi) - rate(lo)) + '%"><i></i><b></b></div>' +
            ((repeated(c) || c.count > 1)
              ? '<span>' + fmt(lo / d, p) + ' – ' + fmt(hi / d, p) + '</span>'
              : '') +
            '</div>';
        };
        const row = (c) => {
          const trial = repeated(c) ? '30 starts' : trials(c);
          return '<details class="pg-detail"><summary><div class="pg-row" data-build="' +
            (c.id === 'netscript' ? 'current' : c.variant === 'preview' ? 'preview' : 'peer') +
            '"><div class="pg-build"><span><strong>' + escape(buildName(c)) +
            '</strong>' + layer(c) + '</span><small>' + trial + '</small></div>' +
            pair.map((_, i) => values(c, i)).join('') + '</div>' +
            (view === '3' ? startup(c) : '') + '</summary><div class="pg-notes">' +
            inspection(c) + evidence(c, true) + '</div></details>';
        };
        const grid = state.layout === 'graph';
        const top = '<div class="pg-legend"><span>Implementation</span>' +
          pair.map(([, t], i) =>
            '<span>' + (view === '0' ? ['Responses/s', 'p99, ms'][i] : t) + '</span>'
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
          const pending = items.filter((c) => !c.count && !waiting.some((w) => w.id === c.id));
          const observed = items.filter((c) => c.count);
          const unavailable = (rows, label) => rows.length
            ? '<div class="pg-pending"><strong>' + label + '</strong><div>' +
              rows.map((c) => '<span>' + escape(shortName(c)) + layer(c, true) + '</span>').join('') +
              '</div></div>'
            : '';
          return (grid ? graphics(items) : observed.map(row).join('')) + retesting +
            unavailable(pending, 'Not measured yet at ' + cpu + ' vCPU') +
            (fixed && grid
              ? unavailable(observed.filter((c) => !c.runs?.length), 'Run details unavailable')
              : '');
        }
        const runs = all.filter((c) => c.count && !held(c));
        const counts = new Set(runs.map((c) => c.count));
        const paired = runs.some((c) => c.selected);
        function rateSummary() {
          const summaries = pair.map(([id, label]) => {
            const checks = runs.flatMap((c) => outcomes(c, id));
            if (!checks.length) return '';
            const passed = checks.filter(Boolean).length;
            return passed + ' of ' + checks.length + ' passed at ' + label + '.';
          });
          if (!summaries.some(Boolean)) return '';
          return '<p class="pg-caution">' + summaries.join(' ') +
            ' A cross marks a missed target. Select an application to see latency, timeouts and unsent requests.</p>';
        }
        const summary = fixed
          ? rateSummary()
          : paired
          ? '<div class="pg-sample">' +
            choices('sample', 'Run selection', [['selected', 'Best of two'], [
              'median',
              'Median',
            ]]) +
            '<span>' + (state.sample === 'selected'
              ? 'More correct responses per second at 64 connections, with p99 from the same run.'
              : 'Midpoint of each metric across both runs.') +
            '</span></div>'
          : '';
        const notices = [];
        if (view === '0') {
          for (const c of runs) {
            if (c.warmupGainPct) {
              notices.push(escape(shortName(c)) + ' throughput still rose ' +
                c.warmupGainPct.map(n => fmt(n, 2) + '%').join(' and ') +
                ' from minute four to minute five of warm-up.');
            }
          }
          for (const flag of ['infra-limited', 'load-cores-busy']) {
            const flagged = runs.filter(c => c.runs?.some(r =>
              (state.sample === 'median' || r.selected) && r.flags.includes(flag)
            ));
            if (flagged.length) {
              notices.push('<strong>' + flagText([flag]) + '</strong> at 64 connections for ' +
                flagged.map(c => escape(shortName(c))).join(', ') +
                (state.sample === 'median' ? ' in at least one run.' : '.'));
            }
          }
        }
        const notes = notices.length ? '<div class="pg-run-note">' + notices.join(' ') + '</div>' : '';
        const note = runs.some(repeated)
          ? 'Cold and warm starts show the median and range of 30 starts where available.'
          : counts.size === 1 && counts.has(2)
          ? (paired ? '' : 'Two runs per app. Values show the median and range.')
          : counts.size === 1 && counts.has(1)
          ? 'One run per app.'
          : 'Each row shows the run count, median and range.';
        return '<section class="pg-cohort"><div class="pg-sub"><strong>' + views[view][1] +
          '</strong><span>' +
          escape(all[0].stage === 'screening' ? 'Exploratory screening' : 'Confirmation') + ' / ' +
          (sql ? 'Plain SQL reference' : 'ORM') + '</span></div>' +
          summary +
          (all[0].stage === 'screening' && (note || cpu === '4')
            ? '<p class="pg-caution">' + note +
              (cpu === '4' ? ' Four vCPUs share two physical cores.' : '') + '</p>'
            : '') +
          notes +
          (all.some((c) => c.variant === 'preview') ? previewKey : '') +
          (grid ? '' : top) + track(all) +
          '<div class="pg-foot">' + escape(key.split(' / ')[0]) + ' · ' +
          escape(report.generatedAt.slice(0, 16).replace('T', ' ')) + ' UTC</div></section>';
      }
      const waiting = variant !== 'default' ? [] : (report.pending || []).filter(
        (c) => c.mode === mode && c.cpu === cpu && c.driverOnly === sql,
      );
      waiting.sort((a, b) => buildName(a).localeCompare(buildName(b), 'en'));
      const results = [...groups].filter(([, rows]) => [...rows.values()].some((c) => c.count)).map(
        ([key, rows]) => group(key, rows),
      ).join('');
      root.querySelector('.pg-result').innerHTML =
        (results || '<p>Waiting for two runs at this CPU budget.</p>') +
        (waiting.length
          ? '<div class="pg-pending"><strong>Pending at ' + cpu + ' vCPU</strong><div>' +
            waiting.map((c) => '<span>' + escape(shortName(c)) + layer(c, true) + '</span>').join(
              '',
            ) +
            '</div></div>'
          : '');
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
      const animate = (pg === 'mode' || pg === 'sample') && state[pg] !== b.value &&
        matchMedia('(prefers-reduced-motion: no-preference)').matches;
      const previous = animate ? [...root.querySelectorAll('.pg-plane')] : [];
      state[pg] = b.value;
      if (pg === 'mode' && b.value === 'raw' && state.view === 'code') state.view = '0';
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
    // The offline study is authored with the manual and bundled at build time.
    if (report.study) {
      const study = document.createElement('details');
      study.className = 'pg-history';
      study.innerHTML = '<summary>' + escape(report.study.title) + ' · 2 Dec 2026</summary>' +
        report.study.content;
      root.append(study);
    }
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

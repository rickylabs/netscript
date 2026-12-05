/**
 * Progressive enhancements for /comparisons/benchmarks/.
 * All charts, tables, and prose are server-rendered in benchmarks.page.ts.
 */

function setupTooltips(root) {
  const tip = document.createElement('div');
  tip.className = 'ns-bench-tooltip';
  tip.hidden = true;
  tip.setAttribute('role', 'status');
  const titleEl = document.createElement('div');
  titleEl.className = 'ns-bench-tooltip__title';
  const bodyEl = document.createElement('div');
  bodyEl.className = 'ns-bench-tooltip__body';
  tip.append(titleEl, bodyEl);
  document.body.appendChild(tip);

  function positionTip(x, y) {
    const pad = 12;
    const vw = globalThis.innerWidth;
    const vh = globalThis.innerHeight;
    const rect = tip.getBoundingClientRect();
    let left = x + pad;
    let top = y - rect.height - pad;
    if (left + rect.width + pad > vw) left = Math.max(pad, x - rect.width - pad);
    if (top < pad) top = Math.min(vh - rect.height - pad, y + pad);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  function showFor(target, pointerEvent) {
    const title = target.getAttribute('data-tip-title');
    const body = target.getAttribute('data-tip-body');
    if (!title) return;
    titleEl.textContent = title;
    bodyEl.textContent = body ?? '';
    tip.hidden = false;
    if (pointerEvent) {
      positionTip(pointerEvent.clientX, pointerEvent.clientY);
    } else {
      const box = target.getBoundingClientRect();
      positionTip(box.left + box.width / 2, box.top);
    }
  }

  function hide() {
    tip.hidden = true;
  }

  root.addEventListener('pointerenter', (event) => {
    const el = event.target?.closest?.('[data-tip-title]');
    if (el) showFor(el, event);
  }, true);

  root.addEventListener('pointermove', (event) => {
    if (tip.hidden) return;
    const el = event.target?.closest?.('[data-tip-title]');
    if (el) positionTip(event.clientX, event.clientY);
  }, true);

  root.addEventListener('pointerleave', (event) => {
    const el = event.target?.closest?.('[data-tip-title]');
    if (el) hide();
  }, true);

  root.addEventListener('focusin', (event) => {
    const el = event.target?.closest?.('[data-tip-title]');
    if (el) showFor(el, null);
  });

  root.addEventListener('focusout', (event) => {
    const el = event.target?.closest?.('[data-tip-title]');
    if (el) hide();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  });
}

function setupLayerSwitchers(root) {
  for (const panel of root.querySelectorAll('[data-layer-panel]')) {
    const buttons = [...panel.querySelectorAll('[data-layer-target]')];
    const layers = [...panel.querySelectorAll('[data-layer]')];
    const subtitleEl = panel.querySelector('[data-dynamic-subtitle]');

    const activate = (targetId) => {
      for (const btn of buttons) {
        const active = btn.getAttribute('data-layer-target') === targetId;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        if (active && subtitleEl && btn.dataset.layerSubtitle) {
          subtitleEl.textContent = btn.dataset.layerSubtitle;
        }
      }
      for (const layer of layers) {
        layer.hidden = layer.getAttribute('data-layer') !== targetId;
      }
    };

    for (const btn of buttons) {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-layer-target');
        if (targetId) activate(targetId);
      });
    }
  }
}

function setupRadarHighlight(root) {
  const container = root.querySelector('[data-radar-container]');
  if (!container) return;
  const legendBtns = [...container.querySelectorAll('[data-radar-series]')];
  const polygons = [...container.querySelectorAll('[data-radar-poly]')];
  let selectedId = null;

  function applyHighlight() {
    for (const btn of legendBtns) {
      const id = btn.getAttribute('data-radar-series');
      btn.setAttribute('aria-pressed', selectedId === id ? 'true' : 'false');
    }
    for (const poly of polygons) {
      const id = poly.getAttribute('data-radar-poly');
      if (!selectedId) {
        poly.style.opacity = '';
        poly.style.strokeWidth = '';
      } else if (id === selectedId) {
        poly.style.opacity = '1';
        poly.style.strokeWidth = '3';
      } else {
        poly.style.opacity = '0.2';
        poly.style.strokeWidth = '1.5';
      }
    }
  }

  for (const btn of legendBtns) {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-radar-series');
      selectedId = selectedId === id ? null : id;
      applyHighlight();
    });
  }
}

function formatMetricValue(key, rawValue) {
  if (rawValue === null || Number.isNaN(rawValue)) return 'N/A';
  switch (key) {
    case 'ramp':
      return `${
        rawValue.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
      } RPS`;
    case 'p99':
      return `${rawValue.toFixed(2)} ms`;
    case 'cold':
      return `${Math.round(rawValue).toLocaleString('en-US')} ms`;
    case 'image':
      return `${rawValue.toFixed(1)} MB`;
    case 'ram':
      return `${rawValue.toFixed(1)} MiB`;
    default:
      return String(rawValue);
  }
}

function setupLeaderboard(root) {
  const board = root.querySelector('[data-leaderboard]');
  if (!board) return;
  const rowsWrap = board.querySelector('[data-leaderboard-rows]');
  const rows = [...board.querySelectorAll('.ns-bench-bar-row')];
  const cohortBtns = [...board.querySelectorAll('[data-cohort-filter]')];
  const metricBtns = [...board.querySelectorAll('[data-metric-key]')];
  const subtitleEl = board.querySelector('[data-leaderboard-subtitle]');
  const countEl = board.querySelector('[data-leaderboard-count]');

  let activeCohort = 'all';
  let activeMetric = 'ramp';

  const METRIC_META = {
    ramp: {
      attr: 'data-ramp',
      higher: true,
      desc: '1-vCPU Ramp Peak 0-Fail RPS (higher is better)',
    },
    p99: {
      attr: 'data-p99-975',
      higher: false,
      desc:
        'Matched p99 ms near 975 RPS (12% tolerance band; lower is better; N/A = saturated before band)',
    },
    cold: {
      attr: 'data-cold',
      higher: false,
      desc: 'Container Cold-Start p50 ms across 30 trials (lower is better)',
    },
    image: {
      attr: 'data-image',
      higher: false,
      desc: 'Production Docker Image Size in MB (smaller is better)',
    },
    ram: {
      attr: 'data-ram',
      higher: false,
      desc: 'Steady 50 RPS App Peak RAM in MiB (lower is better)',
    },
  };

  function readNumeric(row, attr) {
    const raw = row.getAttribute(attr);
    if (!raw || raw === 'na') return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function render() {
    const meta = METRIC_META[activeMetric];
    const matching = [];
    const hidden = [];

    for (const row of rows) {
      const cohort = row.getAttribute('data-cohort');
      const visible = activeCohort === 'all' || cohort === activeCohort;
      row.hidden = !visible;
      if (visible) matching.push(row);
      else hidden.push(row);
    }

    matching.sort((a, b) => {
      const va = readNumeric(a, meta.attr);
      const vb = readNumeric(b, meta.attr);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return meta.higher ? vb - va : va - vb;
    });

    const maxVal = matching.reduce((acc, row) => {
      const v = readNumeric(row, meta.attr);
      return v !== null && v > acc ? v : acc;
    }, 0);

    const frag = document.createDocumentFragment();
    matching.forEach((row, index) => {
      const val = readNumeric(row, meta.attr);
      const rankEl = row.querySelector('[data-rank]');
      const fillEl = row.querySelector('.ns-bench-bar-fill');
      const valEl = row.querySelector('[data-metric-display]');
      const deltaEl = row.querySelector('[data-metric-delta]');

      if (rankEl) rankEl.textContent = val === null ? '—' : String(index + 1);
      if (fillEl) {
        const pct = val !== null && maxVal > 0 ? Math.max(2, (val / maxVal) * 100) : 0;
        fillEl.style.width = `${pct.toFixed(1)}%`;
      }
      if (valEl) valEl.textContent = formatMetricValue(activeMetric, val);
      if (deltaEl) {
        if (activeMetric === 'ramp') {
          deltaEl.textContent = row.getAttribute('data-ramp-delta') || '';
        } else if (activeMetric === 'p99') {
          deltaEl.textContent = val === null
            ? 'saturated'
            : row.getAttribute('data-p99-975-note') || '';
        } else {
          deltaEl.textContent = '';
        }
      }
      frag.appendChild(row);
    });
    for (const row of hidden) frag.appendChild(row);
    rowsWrap.appendChild(frag);

    if (subtitleEl) subtitleEl.textContent = meta.desc;
    if (countEl) countEl.textContent = `${matching.length} shown`;

    for (const btn of cohortBtns) {
      btn.setAttribute(
        'aria-pressed',
        btn.getAttribute('data-cohort-filter') === activeCohort ? 'true' : 'false',
      );
    }
    for (const btn of metricBtns) {
      btn.setAttribute(
        'aria-pressed',
        btn.getAttribute('data-metric-key') === activeMetric ? 'true' : 'false',
      );
    }
  }

  for (const btn of cohortBtns) {
    btn.addEventListener('click', () => {
      activeCohort = btn.getAttribute('data-cohort-filter') || 'all';
      render();
    });
  }

  for (const btn of metricBtns) {
    btn.addEventListener('click', () => {
      activeMetric = btn.getAttribute('data-metric-key') || 'ramp';
      render();
    });
  }
}

function setupSubsystemsTabs(root) {
  const widget = root.querySelector('[data-subsystems-tabs]');
  if (!widget) return;
  const tabs = [...widget.querySelectorAll('[role="tab"]')];
  const panels = [...widget.querySelectorAll('[role="tabpanel"]')];

  function selectTab(index, focusTab) {
    const target = tabs[index];
    if (!target) return;
    const panelId = target.getAttribute('aria-controls');
    tabs.forEach((tab, i) => {
      const selected = i === index;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
    });
    for (const panel of panels) {
      panel.hidden = panel.id !== panelId;
    }
    if (focusTab) target.focus();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(index, false));
    tab.addEventListener('keydown', (event) => {
      let next = null;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      if (next !== null) {
        event.preventDefault();
        selectTab(next, true);
      }
    });
  });
}

function setupSortableExplorer(root) {
  const wrap = root.querySelector('[data-explorer]');
  if (!wrap) return;
  const table = wrap.querySelector('[data-sort-table]');
  const tbody = table?.querySelector('tbody');
  const headers = [...(table?.querySelectorAll('th[data-sort-type]') || [])];
  const filterBtns = [...wrap.querySelectorAll('[data-explorer-filter]')];
  if (!table || !tbody) return;

  function sortBy(colIndex, type, direction) {
    const rows = [...tbody.querySelectorAll('tr')];
    rows.sort((a, b) => {
      const ca = a.children[colIndex];
      const cb = b.children[colIndex];
      const ra = ca?.getAttribute('data-sort-val') ?? ca?.textContent?.trim() ?? '';
      const rb = cb?.getAttribute('data-sort-val') ?? cb?.textContent?.trim() ?? '';

      if (type === 'number') {
        const na = ra === 'na' || ra === '' ? null : Number(ra);
        const nb = rb === 'na' || rb === '' ? null : Number(rb);
        if (na === null && nb === null) return 0;
        if (na === null) return 1;
        if (nb === null) return -1;
        return direction === 'ascending' ? na - nb : nb - na;
      }
      return direction === 'ascending' ? ra.localeCompare(rb) : rb.localeCompare(ra);
    });

    const frag = document.createDocumentFragment();
    for (const row of rows) frag.appendChild(row);
    tbody.appendChild(frag);
  }

  headers.forEach((th, index) => {
    const btn = th.querySelector('.ns-bench-sort-btn');
    if (!btn) return;
    btn.addEventListener('click', () => {
      const current = th.getAttribute('aria-sort');
      const defaultDir = th.getAttribute('data-sort-default') || 'descending';
      const next = current === 'descending'
        ? 'ascending'
        : current === 'ascending'
        ? 'descending'
        : defaultDir;
      for (const h of headers) h.removeAttribute('aria-sort');
      th.setAttribute('aria-sort', next);
      sortBy(index, th.getAttribute('data-sort-type') || 'string', next);
    });
  });

  for (const btn of filterBtns) {
    btn.addEventListener('click', () => {
      const cohort = btn.getAttribute('data-explorer-filter') || 'all';
      for (const b of filterBtns) {
        b.setAttribute(
          'aria-pressed',
          b.getAttribute('data-explorer-filter') === cohort ? 'true' : 'false',
        );
      }
      for (const row of tbody.querySelectorAll('tr')) {
        row.hidden = cohort !== 'all' && row.getAttribute('data-cohort') !== cohort;
      }
    });
  }
}

const benchRoot = document.querySelector('.ns-bench-page');
if (benchRoot) {
  setupTooltips(benchRoot);
  setupLayerSwitchers(benchRoot);
  setupRadarHighlight(benchRoot);
  setupLeaderboard(benchRoot);
  setupSubsystemsTabs(benchRoot);
  setupSortableExplorer(benchRoot);
}

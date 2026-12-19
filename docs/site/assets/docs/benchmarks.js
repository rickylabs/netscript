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

/** The ranking chart: workload and CPU budget pick a table, the language filter hides rows. */
function setupRanking(root) {
  const chart = root.querySelector('[data-ranking]');
  if (!chart) return;
  const state = { workload: 'batteries', cpu: '4', cohortFilter: 'all' };
  const layers = [...chart.querySelectorAll('[data-layer]')];
  const rows = [...chart.querySelectorAll('[data-cohort]')];
  const render = () => {
    for (const layer of layers) {
      layer.hidden = layer.dataset.layer !== `${state.workload}-${state.cpu}v`;
    }
    for (const row of rows) {
      const { cohort } = row.dataset;
      row.hidden = state.cohortFilter !== 'all' && cohort !== 'netscript' &&
        cohort !== state.cohortFilter;
    }
  };
  for (const key of Object.keys(state)) {
    const name = key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    const buttons = [...chart.querySelectorAll(`[data-${name}]`)];
    for (const button of buttons) {
      button.addEventListener('click', () => {
        state[key] = button.dataset[key];
        for (const b of buttons) b.setAttribute('aria-pressed', String(b === button));
        render();
      });
    }
  }
  chart.querySelector('[data-cohort-filters]').hidden = false;
}

const benchRoot = document.querySelector('.ns-bench-page');
if (benchRoot) {
  setupTooltips(benchRoot);
  setupLayerSwitchers(benchRoot);
  setupRanking(benchRoot);
}

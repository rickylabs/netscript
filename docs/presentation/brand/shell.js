const $ = (sel) => document.querySelector(sel),
  main = $('main'),
  tip = $('#info'),
  drawer = $('dialog');
const arrow =
  '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20"><path d="M2 10h15m-7-7 7 7-7 7" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>';
let chapter, index, state, file, active, delay;
$('header').innerHTML = '<nav><a aria-label="NetScript home" href="#start">' + assets.signature +
  '</a><a class="top" href="#assistant">AI</a><a class="top" href="#bench">Benchmarks</a><a class="top" href="' +
  docs +
  '">Docs ↗</a><button id="open" aria-haspopup="dialog">Framework <svg width="17" height="16" viewBox="0 0 17 16" aria-hidden="true"><path d="M0 3H17M0 8H17M0 13H11" stroke="currentColor" stroke-width="1.6"/></svg></button></nav>';
drawer.innerHTML =
  '<div class="dirhead"><strong>Framework</strong><button id="close">Close ×</button></div>' +
  chapters.map(([k, title], i) =>
    '<a href="#' + k + '"><span>' + pad(i + 1) + '</span>' + title + arrow + '</a>'
  ).join('');
$('#open').onclick = () => drawer.showModal();
drawer.onclick = (e) => {
  if (
    e.target === drawer && e.clientX < drawer.getBoundingClientRect().left ||
    e.target.closest('a,button')
  ) drawer.close();
};
const btn = (n, i, sel, attr = 'set') =>
  '<button aria-pressed="' + (i === sel) + '" data-' + attr + '="' + i + '">' + esc(n) +
  '</button>';
const files = () => chapter[5] ? chapter[5].split('|') : [];
function codeBlock(names, selected, single) {
  const name = names[selected],
    src = assets.files[name],
    tokens = assets.symbols[name]?.tokens || [];
  let s = '', last = 0;
  tokens.forEach(([start, len, k, ti], i) => {
    s += esc(src.slice(last, start)) + '<span class="' + k + '"' +
      (ti ? ' data-token="' + i + '"' : '') + '>' +
      esc(src.slice(start, start + len)) + '</span>';
    last = start + len;
  });
  s += esc(src.slice(last));
  return '<div class="files"><div class="tabs fileNames" role="group" aria-label="Source files">' +
    names.map((v, j) =>
      j === selected && (names.length === 1 || single)
        ? '<span class="filename">' + esc(v) + '</span>'
        : single
        ? ''
        : btn(v, j, selected, 'file')
    ).join('') +
    '</div><button data-copy>Copy</button></div><pre tabindex="0" aria-keyshortcuts="ArrowRight ArrowLeft Escape" aria-description="Use left and right arrows to inspect types. Escape closes the tooltip." aria-label="' +
    esc(name) +
    '"><code data-source="' + esc(name) + '">' + s + '</code></pre>';
}
function renderSource() {
  if (!files().length) return;
  $('#code').innerHTML = codeBlock(files(), file, !index);
  const current = $('#code [aria-pressed=true]');
  if (current) current.parentElement.scrollLeft = Math.max(0, current.offsetLeft - 12);
}
function hide() {
  clearTimeout(delay);
  tip.hidden = true;
  if (active) {
    active.removeAttribute('aria-describedby');
    active.closest('pre')?.removeAttribute('aria-describedby');
  }
  active = null;
}
function reveal(t) {
  hide();
  const tok = assets.symbols[t.closest('code').dataset.source].tokens[t.dataset.token];
  tip.innerHTML = '<div>TypeScript</div><code>' + esc(tok[3]) + '</code>' +
    (tok[4] ? '<p>' + esc(tok[4]) + '</p>' : '');
  active = t;
  t.setAttribute('aria-describedby', 'info');
  tip.hidden = false;
  tip.scrollTop = 0;
  const r = t.getBoundingClientRect();
  tip.style.left = Math.max(10, Math.min(r.left, innerWidth - tip.offsetWidth - 10)) + 'px';
  tip.style.top = Math.max(
    8,
    r.bottom + tip.offsetHeight + 20 < innerHeight ? r.bottom + 10 : r.top - tip.offsetHeight - 10,
  ) + 'px';
}
document.addEventListener('pointerover', (e) => {
  if (tip.contains(e.target)) {
    clearTimeout(delay);
    return;
  }
  if (e.target.matches('[data-token]') && e.pointerType === 'mouse') reveal(e.target);
});
document.addEventListener('pointerout', (e) => {
  if (e.pointerType === 'mouse' && (e.target.matches('[data-token]') || tip.contains(e.target))) {
    delay = setTimeout(hide, 230);
  }
});
document.addEventListener(
  'focusin',
  (e) => e.target.matches('[data-token]') ? reveal(e.target) : hide(),
);
document.addEventListener('pointerdown', (e) => {
  if (!tip.contains(e.target) && !e.target.matches('[data-token]')) hide();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hide();
  if (
    !e.target.matches('pre') || e.altKey || e.ctrlKey || e.metaKey ||
    !['ArrowLeft', 'ArrowRight'].includes(e.key)
  ) return;
  const tokens = [...e.target.querySelectorAll('[data-token]')];
  if (!tokens.length) return;
  e.preventDefault();
  const step = e.key === 'ArrowRight' ? 1 : -1;
  const i = tokens.indexOf(active);
  const next = tokens[((i < 0 && step < 0 ? 0 : i) + step + tokens.length) % tokens.length];
  next.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  reveal(next);
  e.target.setAttribute('aria-describedby', 'info');
});
document.addEventListener('scroll', (e) => {
  if (!active || tip.contains(e.target)) return;
  if (active.closest('pre') === document.activeElement) {
    const symbol = active;
    const pre = symbol.closest('pre');
    const box = symbol.getBoundingClientRect(), area = pre.getBoundingClientRect();
    if (box.top >= Math.max(area.top, 0) && box.bottom <= Math.min(area.bottom, innerHeight)) {
      reveal(symbol);
      pre.setAttribute('aria-describedby', 'info');
      return;
    }
  }
  hide();
}, true);
addEventListener('resize', hide);
function intro() {
  const [, title, q, lead] = chapter;
  return '<section class="intro"><div class="eyebrow">' + title +
    (['notify', 'push'].includes(chapter[0]) ? ' · Upcoming in 0.0.12' : '') + '</div><h1>' + q +
    '</h1><p>' +
    lead + '</p></section>';
}
function stage() {
  const [k, title, , , controls, , out] = chapter;
  if (labs[k]) return '<div class="lab"></div>';
  if (scenes[k]) {
    return '<div class="matter">' + player(k) +
      '</div><div class="outcome" aria-live="polite"></div>';
  }
  if (k === 'saga') return '<div class="matter">' + holdView() + '</div>';
  if (k === 'trace') {
    return '<div class="matter">' + traceView(state) +
      '</div><div class="outcome" aria-live="polite">' + esc(assets.spans[state][4]) + '</div>';
  }
  const description = out.split('|')[state];
  const c = controls
    ? '<div class="tabs choices" role="group" aria-label="' + title + '">' +
      controls.split('|').map((v, i) => btn(v, i, state)).join('') + '</div>'
    : '';
  const [note, tag] = demoLabels[k];
  return '<div class="matter"><div class="meta"><span>' + note + '</span><span>' + tag +
    '</span></div>' + c + '<div class="visual">' + testView(k, state) +
    '</div></div><div class="outcome" aria-live="polite">' + esc(description) + '</div>';
}
function turn() {
  disposeMovie();
  hide();
  const [k, title] = chapter;
  const prev = chapters[index - 1], next = chapters[(index + 1) % chapters.length];
  document.title = title + ' | NetScript';
  document.body.dataset.page = k;
  $('nav a').innerHTML = index
    ? assets.signature
    : '<svg class="nameplate" viewBox="40 0 156 40" width="156" height="40" aria-label="NetScript" role="img"><path ' +
      assets.signature.split('<path ')[3];
  document.querySelectorAll('a[href^="#"]').forEach((a) =>
    a.getAttribute('href') === '#' + k
      ? a.setAttribute('aria-current', 'page')
      : a.removeAttribute('aria-current')
  );
  if (!index) {
    home();
    return;
  }
  if (catalogPages[k]) return catalogPages[k]();
  if (k === 'bench') {
    main.innerHTML =
      '<article><h1>NetScript benchmarks</h1><div id="ns-matrix"></div><section id="compare">' +
      compare() + '</section><footer><a href="#start">Back to NetScript ' + arrow +
      '</a></footer></article>';
    renderNetScriptBench($('#ns-matrix'), assets.snapshot);
    globalThis.scrollTo(0, 0);
    return;
  }
  main.innerHTML = '<article>' + topicNav(k) + '<div class="spread">' + intro() +
    '<div class="example">' + stage() +
    '<section id="proof">' + boundary() + '</section>' + (k === 'auth' ? apiReference() : '') +
    manualLink(k) + '</div>' +
    (files().length
      ? '<section class="source"><h2>Source</h2><div id="code"></div></section>'
      : '') +
    '</div>' +
    '<footer>' +
    (prev
      ? '<a class="previous" href="#' + prev[0] + '">' + arrow + prev[1] + '</a>'
      : '<span></span>') +
    '<a class="next" href="#' + next[0] + '">' + next[1] + arrow + '</a></footer></article>';
  renderSource();
  if (labs[k]) mountLab(k, $('.lab'));
  exercise();
  if (k === 'trace') mountTrace($('.waterfall'));
  if (k === 'saga') mountHold($('.reservation'));
  mountMovie(k);
  globalThis.scrollTo(0, 0);
}
function route() {
  index = Math.max(0, chapters.findIndex((c) => c[0] === location.hash.slice(1)));
  chapter = chapters[index];
  file = 0;
  state = ({ trace: 5 })[chapter[0]] || 0;
  turn();
}
main.onclick = async (e) => {
  const b = e.target.closest('button');
  if (!b) {
    if (e.target.matches('[data-token]') && getSelection().isCollapsed) reveal(e.target);
    return;
  }
  if (b.hasAttribute('data-signing')) {
    const next = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(next));
    b.nextElementSibling.textContent = secretJSON(next);
    return;
  }
  if (b.hasAttribute('data-zoom')) {
    const dialog = $('#capture-view');
    dialog.showModal();
    return;
  }
  if (b.hasAttribute('data-copy')) {
    const selected = b.closest('.files').nextElementSibling.querySelector('code');
    try {
      await navigator.clipboard.writeText(selected.textContent);
      b.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(selected);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      b.textContent = document.execCommand('copy') ? 'Copied' : 'Selected';
    }
    setTimeout(() => b.textContent = 'Copy', 1700);
    return;
  }
  const k = chapter[0];
  if (index === 0 && b.dataset.set !== undefined) {
    move(+b.dataset.set);
    return;
  }

  if (b.dataset.set !== undefined) {
    state = +b.dataset.set;
    hide();
    const lookup = {
      sdk: [0, 3],
      trace: [3, 3, 3, 2, 2, 0, 1, 4],
      service: [0, 1, 2],
      plugin: [0, 1],
      agents: [0, 1, 2],
      triggers: [0, 0],
      ai: [0, 0, 0],
    };
    const change = lookup[k]?.[state];
    if (change !== undefined && change !== file && change < files().length) {
      file = change;
      renderSource();
    }
    if (k === 'trace') {
      $('.outcome').textContent = assets.spans[state][4];
    } else {
      const wrap = $('.example');
      wrap.querySelectorAll('[data-set]').forEach((el) =>
        el.setAttribute('aria-pressed', String(+el.dataset.set === state))
      );
      $('.visual').innerHTML = testView(k, state);
      $('.outcome').textContent = chapter[6].split('|')[state];
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        $('.visual').firstElementChild?.animate([
          { opacity: .55, transform: 'translate(-3px,3px)' },
          { opacity: 1, transform: 'none' },
        ], { duration: 245, easing: 'ease-out' });
      }
    }
  }
  if (b.dataset.set !== undefined) {
    $('#proof').innerHTML = boundary();
    exercise();
  }
  if (b.dataset.file !== undefined) {
    file = +b.dataset.file;
    renderSource();
    $('[data-file="' + file + '"]').focus({ preventScroll: true });
  }
};
main.onchange = (e) => {
  if (e.target.hasAttribute('data-topic')) location.hash = e.target.value;
  if (e.target.id === 'peer') {
    $('#compare').innerHTML = compare(e.target.value);
    $('#peer').focus({ preventScroll: true });
  }
};
addEventListener('hashchange', route);
route();

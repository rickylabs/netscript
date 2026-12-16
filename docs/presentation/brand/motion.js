// Render the editable Figma Motion layers as SVG, preserving their pixel grid at
// any density. All tracks share one clock so seeking also updates the caption.
const scenes = {
  jobs: {
    prompt: 'Rejected attempts',
    options: [0, 1, 2],
    selected: 2,
    label: 'Receipt delivery and retry delays',
  },
  streams: {
    prompt: 'Saved before disconnect',
    options: [42, 43],
    selected: 42,
    label: 'Delivery and replay of order updates',
  },
};
const colors = {
  ink: white,
  muted: ash,
  rim,
  shade: black,
  rule,
  signal: orange,
  active: '#ff936c',
  base: carbon,
  panel: mid,
  well: '#090b0d',
};
globalThis.disposeMovie = () => {};
globalThis.player = function () {
  return '<div class="mode"><button aria-pressed="true">Try it</button><button aria-pressed="false">Watch example</button></div><div class="movie"></div>';
};
function guided(k) {
  const { prompt, options, selected, label } = scenes[k];
  return '<div class="experiment" role="group" aria-label="' + prompt + '"><span>' + prompt +
    '</span>' + options.map((i) => btn(i, i, selected, 'option')).join('') +
    '</div><svg viewBox="0 0 600 466" role="img" aria-label="' + label +
    '"></svg><div class="transport"><button type="button">Play</button><input type="range" min="0" max="1" step="0.01" value="0" aria-label="Animation position"><button class="speed" aria-label="Play at half speed" aria-pressed="false">1×</button></div>';
}
function artwork(scene, svg) {
  svg.innerHTML = scene.layers.map((layer) => {
    const body = layer.paths.map(([d, f, s, w]) => path(d, colors[f], colors[s], w)).join('') +
      layer.text.map(([s, x, y, z, tone, style, anchor]) =>
        label(x, y + 3 + z * .84, esc(s), colors[tone], z, anchor, style === 'mono')
      ).join('');
    return g(layer.x, layer.y, '<g>' + body + '</g>', layer.name);
  }).join('');
  const anims = [];
  scene.layers.forEach(({ tracks }, i) => {
    const el = svg.children[i].firstElementChild;
    for (const [attr, keys] of Object.entries(tracks)) {
      const prop = attr === 'a' ? 'opacity' : 'transform';
      const frames = keys.map(([t, v], j) => ({
        offset: t / scene.duration,
        easing: keys[j + 1]?.[2] || 'ease-in-out',
        [prop]: attr === 'a' ? v : 'translate' + attr.toUpperCase() + '(' + v + 'px)',
      }));
      if (frames[0].offset > 0) frames.unshift({ ...frames[0], offset: 0 });
      if (frames.at(-1).offset < 1) frames.push({ ...frames.at(-1), offset: 1 });
      const a = el.animate(frames, { duration: scene.duration * 1000, fill: 'both' });
      a.pause();
      anims.push(a);
    }
  });
  return anims;
}
globalThis.mountMovie = function (k, overview = false) {
  const holder = $('.movie');
  if (!holder) return;
  const tabs = [...holder.previousElementSibling.querySelectorAll('button')];
  let dispose = () => {};
  function select(i) {
    dispose();
    tabs.forEach((t, j) => t.setAttribute('aria-pressed', String(i === j)));
    if (i === 0) dispose = deliveryLab(k, holder, overview ? null : $('.outcome'));
    else {
      holder.innerHTML = guided(k);
      dispose = playExample(k, overview);
    }
  }
  tabs.forEach((b, i) => b.onclick = () => select(i));
  select(overview ? 1 : 0);
  globalThis.disposeMovie = () => {
    dispose();
    globalThis.disposeMovie = () => {};
  };
};
function playExample(k, overview) {
  const box = $('.movie');
  if (!box) return;
  const svg = box.querySelector('svg'),
    toggle = box.querySelector('.transport button'),
    slider = box.querySelector('input'),
    speed = box.querySelector('.speed');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let wantsPlay = !reduce.matches,
    inView = false,
    last,
    scene,
    anims = [],
    pos = 0,
    raf,
    clock = 0,
    rate = 1;
  function sync(t) {
    pos = Math.max(0, Math.min(scene.duration, t));
    if (pos === scene.duration) wantsPlay = false;
    slider.value = pos;
    slider.style.setProperty('--played', pos / scene.duration * 100 + '%');
    slider.setAttribute('aria-valuetext', pos.toFixed(1) + ' seconds');
    toggle.textContent = pos === scene.duration ? 'Replay' : wantsPlay ? 'Pause' : 'Play';
    for (const a of anims) a.currentTime = pos * 1000;
    const cue = scene.notes.findLast((c) => c[0] <= pos);
    if (overview || cue === last) return;
    last = cue;
    state = cue[1];
    $('.outcome').textContent = cue[2];
  }
  function frame(t) {
    if (!box.isConnected) return;
    sync(pos + Math.max(0, t - clock) * rate / 1000);
    clock = t;
    if (wantsPlay) raf = requestAnimationFrame(frame);
  }
  function run() {
    cancelAnimationFrame(raf);
    sync(pos);
    if (!inView || document.hidden || !wantsPlay) return;
    clock = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function choose(i) {
    anims.forEach((a) => a.cancel());
    scene = orderScene(k, i);
    anims = artwork(scene, svg);
    slider.max = scene.duration;
    box.querySelectorAll('[data-option]').forEach((b) =>
      b.setAttribute('aria-pressed', String(+b.dataset.option === i))
    );
    wantsPlay = !reduce.matches;
    pos = reduce.matches ? scene.stops[0] : 0;
    run();
  }
  const watch = new IntersectionObserver(([entry]) => {
    inView = entry.intersectionRatio >= .45;
    run();
  }, { threshold: [0, .45] });
  const preference = () => {
    if (reduce.matches) {
      wantsPlay = false;
      run();
    }
  };
  watch.observe(svg);
  document.addEventListener('visibilitychange', run);
  reduce.addEventListener('change', preference);
  const clear = () => {
    watch.disconnect();
    cancelAnimationFrame(raf);
    anims.forEach((a) => a.cancel());
    document.removeEventListener('visibilitychange', run);
    reduce.removeEventListener('change', preference);
  };
  toggle.onclick = () => {
    wantsPlay = !wantsPlay;
    if (pos === scene.duration) pos = 0;
    if (wantsPlay) inView = true;
    run();
  };
  speed.onclick = () => {
    rate = rate === 1 ? .5 : 1;
    speed.textContent = rate + '×';
    speed.setAttribute('aria-pressed', String(rate < 1));
  };
  slider.oninput = () => {
    wantsPlay = false;
    pos = +slider.value;
    run();
  };
  box.querySelectorAll('[data-option]').forEach((b) => b.onclick = () => choose(+b.dataset.option));
  choose(scenes[k].selected);
  return clear;
}

const overview = [
  [
    'In process',
    'Run Orders inside the web app.',
    'Register the service once. Local calls go through the same request handlers as HTTP.',
  ],
  [
    'HTTP',
    'Give Orders its own process.',
    'Remove the local transport. The SDK finds the service over HTTP. The call to orders.get stays the same.',
  ],
  [
    'Jobs',
    'Send the receipt after checkout.',
    'A worker retries the email if delivery fails. The customer never waits for the mail server.',
  ],
  [
    'Events',
    'Hold stock until payment.',
    'An order starts a 15-minute timer. If payment never arrives, the saga asks inventory to release the stock.',
  ],
];
const docs = 'https://rickylabs.github.io/netscript/';
function cover() {
  return '<section class="opening"><div class="hero"><h1>A TypeScript framework for web apps and distributed systems.</h1><div class="cta"><a class="next" href="#orders">See the code ' +
    arrow + '</a><a href="' + docs + '">Documentation ' +
    arrow.replace('<path', '<path transform="rotate(-45 10 10)"') +
    '</a></div></div><div class="monogram">' + assets.logo + '</div></section>';
}
globalThis.home = function () {
  document.title = 'NetScript';
  main.innerHTML = '<article>' + cover() +
    '<section id="orders"><div class="tabs choices" aria-label="Order example" role="group">' +
    overview.map(([v], i) => btn(v, i, state)).join('') +
    '</div><div class="spread"><section class="intro" aria-live="polite"></section><section class="example"></section><section class="source"><h2>Source</h2><div id="code"></div></section></div></section>' +
    feature('commands') + followOrder() +
    '<section class="studioHome"><div id="aiPicker"></div><div id="aiDemo"></div></section>' +
    directory() + '</article>';
  mountTrace($('.waterfall'));
  mountLab('commands', $('#home-commands .lab'));
  aiGallery();
  mountLookup($('#lookup'));
  move(0);
  if (location.hash === '#orders') $('#orders').scrollIntoView();
  else globalThis.scrollTo(0, 0);
};
let anim;
function move(i) {
  disposeMovie();
  cancelAnimationFrame(anim);
  const old = state;
  state = i;
  file = i;
  const [, h, p] = overview[i], key = ['sdk', 'sdk', 'jobs', 'saga'][i];
  $('#orders .intro').innerHTML = '<h2>' + h + '</h2><p>' + p + '</p>';
  $('#orders .example').innerHTML =
    (i === 2 ? player('jobs') : i === 3 ? holdView() : architecture(i)) + '<a href="#' +
    key + '">' + ['Explore the SDK', 'Explore the SDK', 'Retry a delivery', 'Run the saga'][i] +
    ' ' + arrow + '</a>';
  $('#orders .choices').querySelectorAll('button').forEach((b, j) =>
    b.setAttribute('aria-pressed', String(j === i))
  );
  renderSource();
  const target = $('#orders .example');
  if (i === 3) return mountHold(target.querySelector('.reservation'));
  if (i === 2) {
    mountMovie('jobs', true);
    return;
  }
  if (old === i || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (i > 1 || old > 1) {
    target.querySelector('svg').animate([{ opacity: .45 }, { opacity: 1 }], { duration: 240 });
    return;
  }
  const start = performance.now();
  const tick = (t) => {
    if (!target.isConnected) return;
    const u = Math.min(1, Math.max(0, (t - start) / 480)), ease = u * u * (3 - 2 * u);
    const svg = target.querySelector('.plate');
    const hosts = processHosts(old + (i - old) * ease);
    svg.querySelector('[data-part="Hosts"]').innerHTML = hosts;
    svg.querySelector('[data-part="Caption"]').style.opacity = String(Math.max(0, (u - .65) / .35));
    if (u < 1) anim = requestAnimationFrame(tick);
  };
  tick(start);
}
function followOrder() {
  return '<section class="story spread" id="follow"><div class="intro">' +
    '<div class="eyebrow">Tracing</div><h2>Checkout took 45 ms. What ran after that?</h2>' +
    '<p>The web app returned before the risk check started. Follow the order from the request to a Python task, then back to the browser.</p></div>' +
    '<div class="example">' + traceView() + '</div>' +
    '<div class="source"><div class="source-panel">' + codeBlock(['task.ts'], 0, true) +
    '</div><a href="#trace">Inspect the trace ' + arrow + '</a></div></section>' +
    '<section class="story spread" id="lookup"><div class="intro">' +
    '<div class="eyebrow">AI tools</div><h2>Can a customer look up someone else’s order?</h2>' +
    '<p>The model supplies an order ID. Your tool checks it against the signed-in customer. Switch accounts and run the same lookup.</p></div>' +
    '<div class="example"><div class="tabs choices" role="group" aria-label="Signed-in customer">' +
    btn('Order owner', 0, 0, 'customer') + btn('Other customer', 1, 0, 'customer') +
    '</div><div class="lookupBody"></div></div>' +
    '<div class="source"><div class="source-panel">' + codeBlock(['tool.ts'], 0, true) +
    '</div><a href="#ai">Explore AI tools ' + arrow + '</a></div></section>';
}
function mountLookup(host) {
  const body = host.querySelector('.lookupBody');
  const buttons = host.querySelectorAll('[data-customer]');
  function run(i) {
    buttons.forEach((el, j) => el.setAttribute('aria-pressed', String(i === j)));
    body.innerHTML = toolView(i);
    const target = body.firstElementChild;
    callLookup(target, i).catch(() =>
      target.querySelector('.answer').textContent = 'Lookup unavailable'
    );
  }
  buttons.forEach((button, i) => button.onclick = () => run(i));
  run(0);
}
function directory() {
  const groups = [
    ['Services', 'sdk', 'keys', 'api', 'auth', 'commands', 'service', 'cache', 'plugin'],
    ['Agents and AI', 'assistant', 'ai', 'surface', 'chat', 'mcpapps', 'skills', 'agents', 'runs'],
    ['Background work', 'jobs', 'saga', 'triggers', 'streams'],
    ['Web and UI', 'cli', 'create', 'components', 'ui'],
    ['Delivery', 'notify', 'push'],
    ['Operations', 'console', 'trace', 'bench', 'packages'],
  ];
  return '<div class="inventoryHeader"><h2>The framework</h2><a href="#packages">Browse packages ' +
    arrow + '</a></div><section class="routes">' +
    groups.map(([h, ...keys]) =>
      '<div><h3>' + h + '</h3>' + keys.map((k) =>
        '<a href="#' + k + '">' + chapters.find((a) =>
          a[0] === k
        )[1] + arrow + '</a>'
      ).join('') + '</div>'
    ).join('') + '</section>';
}
function feature(key) {
  const [, title, h, lead, , files] = chapters.find((c) => c[0] === key);
  return `<section class="story spread" id="home-${key}">
   <div class="intro"><div class="eyebrow">${title}</div><h2>${h}</h2><p>${lead}</p></div>
   <div class="example"><div class="lab"></div></div>
   <div class="source"><div class="source-panel">${codeBlock([files.split('|')[0]], 0, true)}</div>
   <a href="#${key}">Explore ${title} ${arrow}</a></div></section>`;
}
function aiGallery() {
  const keys = ['assistant', 'surface', 'chat', 'mcpapps', 'skills'];
  const picker = $('#aiPicker'), target = $('#aiDemo');
  picker.innerHTML = options(
    keys.map((key) => [key, chapters.find((c) => c[0] === key)[1]]),
    keys[0],
  );
  const select = (k) => {
    for (const b of picker.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(b.dataset.act === k));
    }
    target.innerHTML = feature(k);
    mountLab(k, target.querySelector('.lab'));
  };
  picker.onclick = (e) => {
    const b = e.target.closest('button');
    if (b) select(b.dataset.act);
  };
  select(keys[0]);
}

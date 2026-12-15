// Only time is simulated. The same handlers back both the chapter and its landing-page example.
const paymentWindow = 15 * 60;
globalThis.reserveOrder = function (definition, id) {
  const saga = { state: structuredClone(definition.initialState) };
  const send = (message) => definition.handlers.get(message.type)(saga, message);
  const payload = { id };
  const [timer] = send({ type: 'OrderPlaced', payload });
  return {
    get status() {
      return saga.state.status;
    },
    pay(seconds) {
      if (this.status !== 'awaiting-payment' || seconds >= paymentWindow) return;
      send({ type: 'PaymentReceived', payload });
    },
    expire() {
      if (this.status !== 'awaiting-payment') return;
      const [effect] = send(timer.message);
      if (effect?.kind === 'compensate') {
        definition.compensations.get(effect.message.type)(saga, effect.message);
      }
    },
  };
};

const clockTime = (s) => pad(Math.floor(s / 60)) + ':' + pad(Math.floor(s % 60));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Progress is never tied to a frame count. Leaving a chapter also detaches its clock.
function clock(host, duration, seconds, paint) {
  const play = host.querySelector('[data-play]');
  let frame, origin, position = 0;
  function stop() {
    cancelAnimationFrame(frame);
    frame = null;
    play.textContent = position >= duration ? 'Replay' : 'Play';
  }
  function seek(value) {
    position = Math.min(duration, Math.max(0, value));
    if (position === duration || !frame) stop();
    paint(position);
  }
  function tick(now) {
    if (!host.isConnected) return stop();
    frame = requestAnimationFrame(tick);
    seek((now - origin) / 1000 * duration / seconds);
  }
  play.onclick = () => {
    if (frame) return stop();
    if (position >= duration) seek(0);
    origin = performance.now() - position / duration * seconds * 1000;
    play.textContent = 'Pause';
    frame = requestAnimationFrame(tick);
  };
  return { stop, seek };
}

globalThis.holdView = function () {
  return '<section class="reservation" aria-label="Simulated payment deadline">' +
    '<div class="meta"><span>Stock reservation</span><span>SO-10480</span></div>' +
    '<div class="holdFace"><div><div class="small">Time left</div><strong>15:00</strong></div>' +
    '<svg viewBox="0 0 144 128" width="144" height="128" aria-hidden="true">' +
    // The slip retracts when the compensation handler cancels the order.
    slab(26, 10, 103, 96, 13, mid, rim, black, 3) +
    path('M66 10H89V43L77 36L66 43Z', ash) +
    rect(38, 73, 79, 22, carbon) +
    '<g class="slip">' + rect(38, 73, 79, 22, white) +
    repeat(17, (i) => rect(45 + i * 4, 78, i % 3 === 0 ? 3 : 1, 12, black)) + '</g></svg></div>' +
    '<div class="countdown" aria-hidden="true">' + repeat(60, () => '<i></i>') + '</div>' +
    '<div class="ticks"><span>0</span><span>5</span><span>10</span><span>15 min</span></div>' +
    '<ol class="history"><li><time>00:00</time>OrderPlaced</li><li><time></time><span></span></li></ol>' +
    '<div class="actions"><button data-pay>Pay now</button><button data-play>Play</button>' +
    '<button data-expire>Skip to expiry</button><button data-reset hidden>Reset</button></div>' +
    '<p class="receiptState" role="status"></p></section>';
};
globalThis.mountHold = function (host) {
  let order, elapsed, minuteTick;
  const get = (s) => host.querySelector(s);
  const bars = host.querySelectorAll('.countdown i');
  const pay = get('[data-pay]'), expire = get('[data-expire]'), reset = get('[data-reset]');
  const timer = clock(host, paymentWindow, 15, (s) => {
    elapsed = s;
    if (!order) order = reserveOrder(orderExamples.checkout, 'SO-10480');
    if (s === paymentWindow) order.expire();
    const status = order.status;
    const done = status !== 'awaiting-payment';
    const paid = status === 'paid';
    const counter = get('strong'), remaining = clockTime(paymentWindow - Math.floor(s));
    if (counter.textContent !== remaining) counter.textContent = remaining;
    const nextTick = Math.floor(s / paymentWindow * bars.length);
    if (minuteTick !== nextTick) {
      minuteTick = nextTick;
      bars.forEach((bar, i) => {
        bar.classList.toggle('elapsed', i < nextTick);
        bar.classList.toggle('current', i === nextTick);
      });
    }
    if (host.dataset.status === status) return;
    host.dataset.status = status;
    get('.history li:last-child time').textContent = done ? clockTime(s) : '15:00';
    get('.history span').textContent = paid
      ? 'PaymentReceived'
      : done
      ? 'PaymentOverdue'
      : 'PaymentOverdue scheduled';
    const focusReset = done && host.contains(document.activeElement);
    pay.hidden = expire.hidden = get('[data-play]').hidden = done;
    reset.hidden = !done;
    if (focusReset) reset.focus({ preventScroll: true });
    const message = paid
      ? 'Payment received. The saga is complete.'
      : done
      ? 'ReleaseStock requested. The order is cancelled.'
      : 'One second here represents one minute at checkout.';
    if (get('.receiptState').textContent !== message) get('.receiptState').textContent = message;
  });
  function finish(paid) {
    timer.stop();
    if (paid) order.pay(elapsed);
    timer.seek(paid ? elapsed : paymentWindow);
  }
  pay.onclick = () => finish(true);
  expire.onclick = () => finish(false);
  reset.onclick = () => {
    order = null;
    timer.seek(0);
    pay.focus({ preventScroll: true });
  };
  timer.seek(0);
};

const spanLabels = ['Web', 'RPC', 'Command', 'Queue', 'Saga', 'Risk task', 'Receipt', 'Stream'];
function describeSpan(i) {
  const [, name, start, ms] = assets.spans[i], end = start + ms;
  const response = assets.spans[0][3];
  const note = start >= response
    ? 'Started ' + (start - response) + ' ms after the response.'
    : end === response
    ? 'Finished with the response.'
    : 'Finished ' + (response - end) + ' ms before the response.';
  return '<div><code>' + esc(name) + '</code><div class="when">' + start + '–' + end +
    ' ms</div></div><div class="num">' + ms + '<small> ms</small></div>' +
    '<p class="verdict">' + note + '</p>';
}
globalThis.traceView = function (selected = 5) {
  const end = Math.max(...assets.spans.map(([, , start, len]) => start + len));
  const at = (ms) => (ms / end * 100) + '%';
  const response = assets.spans[0][3];
  return '<section class="waterfall" style="--response:' + at(response) +
    '" aria-label="Example trace for SO-10480">' +
    '<div class="meta"><span>Example trace</span><span>SO-10480</span></div>' +
    '<div class="axis"><span>Span</span><div class="scale"><span>0</span><span><b>Response</b>' +
    response + ' ms</span><span>' + end + '</span></div><span>ms</span></div>' +
    assets.spans.map(([, name, start, ms], j) =>
      '<button ' + (index ? 'data-set' : 'data-span') + '="' + j + '" class="lane" aria-label="' +
      esc(name) + ' from ' + start + ' to ' + (start + ms) + ' milliseconds" aria-pressed="' +
      (j === selected) + '"><span>' + spanLabels[j] + '</span><span class="track">' +
      '<span class="spanbar" style="left:' + at(start) + ';width:' + at(ms) + '"></span>' +
      '</span><span>' + ms + '</span></button>'
    ).join('') +
    '<div class="transport"><button data-play>Play</button><input type="range" min="0" max="' +
    end +
    '" step="1" aria-label="Trace time"><span></span></div>' +
    '<div class="readout" aria-live="polite">' + describeSpan(selected) + '</div></section>';
};
globalThis.mountTrace = function (host) {
  const slider = host.querySelector('input');
  const lanes = host.querySelectorAll('.lane');
  const end = Number(slider.max);
  const player = clock(host, end, 7.5, (t) => {
    const time = Math.round(t);
    slider.value = time;
    slider.setAttribute('aria-valuetext', time + ' milliseconds');
    slider.nextElementSibling.textContent = time + ' ms';
    host.style.setProperty('--played', (100 * t / end) + '%');
    host.classList.toggle('playing', t < end);
    lanes.forEach((el, j) => {
      const [, , start, ms] = assets.spans[j];
      el.style.setProperty(
        '--remaining',
        Math.max(0, Math.min(100, 100 * (1 - (t - start) / ms))) + '%',
      );
      el.classList.toggle('running', t >= start && t < start + ms);
    });
  });
  slider.oninput = () => {
    player.stop();
    player.seek(Number(slider.value));
  };
  lanes.forEach((el, i) => {
    el.onclick = () => {
      lanes.forEach((node) => node.setAttribute('aria-pressed', String(el === node)));
      host.querySelector('.readout').innerHTML = describeSpan(i);
    };
  });
  player.seek(end);
  host.querySelector('[data-play]').textContent = 'Play';
};

// The tool's public arguments and the private session arrive independently.
function lookupInputs(i) {
  return [i === 2 ? 'SO-99999' : 'SO-10480', i === 1 ? 'C-42' : 'C-17'];
}
globalThis.toolView = function (i) {
  const [order, customer] = lookupInputs(i);
  return '<div class="lookup">' + plate(
    'The model supplies order ' + order +
      '. The server supplies customer ' + customer + ' from the session.',
    259,
    label(111, 26, 'Model input', ash, 20) + label(370, 26, 'Server session', ash, 20) +
      label(111, 64, order, white, 26, 'middle', true) +
      label(370, 64, customer, white, 26, 'middle', true) +
      line('M111 83V99L171 159H240M370 83V99L310 159H240V192', rim, 1.5) +
      '<path class="queryPath" d="M111 83V99L171 159H240V192M370 83V99L310 159H240V192" fill="none" stroke="' +
      orange + '" stroke-width="3"/>' +
      pin(240, 159) + slab(111, 192, 258, 52, 8, mid, rim) +
      label(240, 225, 'order-status', white, 21, 'middle', true),
  ) +
    '<div class="toolReturn"><span>Returned to model</span><code class="answer" role="status">…</code></div>' +
    (index
      ? '<div class="argument"><button data-argument>Try adding <code>customerId: "C-17"</code>' +
        arrow +
        '</button><div role="status"></div></div>'
      : '') +
    '</div>';
};
globalThis.callLookup = async function (host, i) {
  const [order, customer] = lookupInputs(i);
  const check = host.querySelector('[data-argument]');
  if (check) {
    check.onclick = async () => {
      const result = check.nextElementSibling;
      result.textContent = await orderExamples.checkExtraArgument(customer, order);
      if (result.textContent === 'ToolInputValidationError') {
        result.insertAdjacentHTML(
          'beforeend',
          '<p>The schema accepts only orderId. The handler never ran.</p>',
        );
      }
    };
  }
  const result = await orderExamples.lookup(customer, order);
  const answer = host.querySelector('.answer');
  if (!answer) return;
  const show = () => {
    answer.textContent = JSON.stringify(result);
  };
  if (reduced()) return show();
  setTimeout(show, 440);
};

globalThis.secretJSON = (configured) =>
  JSON.stringify({ signingKey: orderExamples.createRedactedSecretHandle(configured) }, null, 2);

function apiRoute() {
  const api = assets.openapi;
  const [route, endpoint] = Object.entries(api.paths)[0];
  return { path: api.servers[0].url + route, operation: endpoint.post };
}
globalThis.apiReference = function () {
  const { path, operation } = apiRoute();
  const schema = operation.responses['200'].content['application/json'].schema;
  const rows = Object.entries(schema.properties).map(([name, prop]) => [name, prop.type]);
  return '<details class="evidence api"><summary>OpenAPI ' + esc(assets.openapi.openapi) +
    '</summary><code>POST ' + esc(path) + '</code><div class="small">200 OK</div>' + table(rows) +
    '<a download="orders.openapi.json" href="data:application/json;charset=utf-8,' +
    encodeURIComponent(JSON.stringify(assets.openapi, null, 2)) +
    '">Download orders.openapi.json ↓</a></details>';
};

globalThis.routeChecks = function (k, stop) {
  const auth = k === 'auth';
  const path = auth ? apiRoute().path.replace('{id}', 'SO-10480') : '/webhooks/payments';
  const steps = auth
    ? [
      ['Identity', stop ? 'Signed in' : '401 Unauthorized'],
      ['Role', stop === 1 ? '403 Forbidden' : 'operator'],
      ['Handler', 'orders.confirm'],
    ]
    : [
      ['Signature', stop ? 'Verified' : 'Rejected'],
      ['Payload', 'Receipt.parse'],
      ['Queue', 'send-receipt'],
    ];
  return '<div class="requestPath"><span>POST</span><code>' + esc(path) + '</code></div>' +
    '<ol class="pipeline">' +
    steps.map(([label, value], i) =>
      '<li class="' + (i === stop ? 'here' : i > stop ? 'idle' : '') + '"><span>' + label +
      '</span><code>' + (i > stop ? 'Skipped' : value) + '</code></li>'
    ).join('') + '</ol>';
};

globalThis.layerView = function (i) {
  const levels = [
    ['Service builder', 'defineService', 'OpenAPI title', 'Orders API'],
    ['Service factory', 'createService', 'Middleware', 'Authn → Authz → RPC'],
    ['Storage interface', 'CacheStore', 'Your adapter', 'get / set / delete / list / close'],
  ];
  const steps = levels.map(([title, code], j) => {
    const top = 25 + j * 87;
    return g(
      0,
      top,
      (i === j
        ? slab(22, 0, 453, 64, 9, mid, rim) + rect(23, 0, 5, 64, orange)
        : rect(22, 0, 453, 64, carbon, rule)) +
        label(44, 39, title, i === j ? white : ash, 20, 'start') +
        label(451, 39, code, i === j ? white : ash, 18, 'end', true),
    );
  });
  return plate(
    'Choose ' + levels[i][1] + ' to change ' + levels[i][2].toLowerCase(),
    286,
    steps.join(''),
  ) +
    table([levels[i].slice(2)]);
};

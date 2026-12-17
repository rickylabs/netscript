// Each view drives a real example from the browser bundle. Only the drawing is timed.
const topicFamilies = [
  ['assistant', 'ai', 'surface', 'chat', 'mcpapps', 'skills', 'agents', 'runs'],
  ['sdk', 'keys', 'api', 'auth', 'commands', 'service', 'cache'],
  ['cli', 'create', 'components', 'ui'],
  ['notify', 'push', 'jobs', 'triggers', 'saga', 'streams'],
  ['plugin', 'console', 'runs', 'trace'],
];
globalThis.topicNav = function (k) {
  const family = topicFamilies.find((group) => group.includes(k));
  if (!family) return '';
  const select = '<label class="related">More examples<select data-topic>' +
    family.map((id) =>
      '<option value="' + id + '" ' + (id === k ? 'selected' : '') + '>' + chapters.find((c) =>
        c[0] === id
      )[1] + '</option>'
    ).join('') + '</select></label>';
  return select + '<div class="family" role="navigation" aria-label="Related examples">' +
    family.map((id) =>
      `<a href="#${id}" ${id === k ? 'aria-current="page"' : ''}>${
        chapters.find((c) => c[0] === id)[1]
      }</a>`
    ).join('') + '</div>';
};
function labButton(id, title, on) {
  return `<button data-act="${id}"${
    on === undefined ? '' : ' aria-pressed="' + on + '"'
  }>${title}</button>`;
}
function options(list, value) {
  return '<div class="choicesLab">' +
    list.map(([id, name]) => labButton(id, name, id === value)).join('') + '</div>';
}
const metric = (name, value) =>
  `<div class="gauge"><span>${esc(name)}</span><strong>${esc(value)}</strong></div>`;
globalThis.mountLab = function (key, host) {
  host.innerHTML =
    '<div class="labBody"></div><div class="labResponse" role="status"></div><details class="evidence"><summary>What runs here</summary><p>' +
    labs[key][1] + '</p></details>';
  const [body, response] = host.children;
  function draw(s, note) {
    if (!host.isConnected) return;
    const target = host.contains(document.activeElement)
      ? document.activeElement.dataset.act
      : null;
    body.innerHTML = s;
    if (target) {
      (body.querySelector('[data-act="' + target + '"]') || body.querySelector('.runKeys button'))
        ?.focus({ preventScroll: true });
    }
    if (note !== response.textContent) response.textContent = note;
  }
  const showError = (e) => {
    response.textContent = 'The example stopped. ' + e.message;
  };
  const run = labs[key][0](draw, host);
  host.onclick = (event) => {
    const b = event.target.closest('button[data-act]');
    if (b) Promise.resolve(run(b.dataset.act)).catch(showError);
  };
  Promise.resolve(run('reset')).catch(showError);
};
function signal(d, move = true) {
  return line(d, rule, 2) +
    (move
      ? `<path d="${d}" stroke="${orange}" stroke-width="3" pathLength="100" stroke-dasharray="20 80" fill="none" class="travel"/>`
      : '');
}
function silicon(active) {
  const leads = repeat(
    8,
    (i) => line(`M${16 + i * 12} -15v12m0 120v12 M-14 ${15 + i * 12}h11m120 0h12`, rim, 2),
  );
  const cells = repeat(
    7,
    (i) =>
      repeat(7, (j) =>
        rect(
          17 + i * 12,
          17 + j * 12,
          8,
          8,
          (i + j) % 5 === 1 && active ? orange : (i * j + i + j) % 3 === 0 ? white : rule,
        )),
  );
  return leads + slab(0, 0, 114, 114, 7, carbon, active ? white : rim) + cells;
}
function docket(color = white) {
  return slab(0, 0, 114, 142, 7, color, color) + rect(13, 14, 32, 6, carbon) +
    line('M82 16h20m-20 5h20 M12 36H102', carbon, 1.5) +
    label(56, 63, 'SO-10480', carbon, 17, 'middle', true) + rect(13, 76, 58, 4, carbon) +
    rect(13, 85, 85, 3, carbon) +
    repeat(19, (i) => rect(13 + i * 4.8, 108, i % 3 ? 1.5 : 3, 20, carbon));
}
function agentDesk(draw, host) {
  let max = 2, agent, iterator, playing = false, finished = false, phase = 0, timer, busy = false;
  let answers = [];
  function render() {
    const count = agent.turns();
    const focus = phase === 1 || phase === 2;
    const lines = signal('M156 104H329', phase === 1) +
      line('M322 97l7 7-7 7', phase === 1 ? orange : ash, 2) +
      signal('M329 159H156', phase === 2) +
      line('M163 152l-7 7 7 7', phase === 2 ? orange : ash, 2);
    const figure = plate(
      'Order lookup. ' + answers.at(-1)[1],
      256,
      lines + g(34, 76, silicon(!focus)) + g(337, 60, docket(phase === 1 ? orange : white)) +
        label(90, 33, 'Model', white, 22) + label(392, 33, 'Orders', white, 22) +
        label(241, 91, 'Tool call', phase === 1 ? orange : ash, 18) +
        label(241, 187, 'Result', phase === 2 ? orange : ash, 18) +
        label(
          90,
          237,
          `${count} / ${max} ${max === 1 ? 'turn' : 'turns'}`,
          ash,
          17,
          'middle',
          true,
        ) + label(393, 237, 'order-status', ash, 17, 'middle', true),
    );
    const history = answers.map(([a, b]) => `<div><span>${a}</span><b>${esc(b)}</b></div>`).join(
      '',
    );
    draw(
      options([['two', '2 turns'], ['one', '1 turn']], max === 1 ? 'one' : 'two') + figure +
        '<div class="runKeys">' +
        labButton('play', finished ? 'Replay' : playing ? 'Pause' : 'Play') +
        (finished ? '' : labButton('step', 'Step')) + labButton('reset', 'Reset') +
        '</div><div class="labLog">' + history + '</div>',
      finished
        ? (count === 1
          ? 'The tool returned a result. The step limit stopped the loop before a reply.'
          : 'Two model turns, one tool call. The customer has an answer.')
        : 'Step through the loop or play it at reading speed.',
    );
  }
  function reset() {
    clearTimeout(timer);
    if (agent && !finished) {
      agent.loop.stop();
      void iterator.return?.();
    }
    agent = experiments.orderAgent(max);
    iterator = agent.events[Symbol.asyncIterator]();
    answers = [['Customer', 'Check SO-10480']];
    phase = 0;
    finished = false;
    playing = false;
  }
  async function advance() {
    const current = iterator;
    while (true) {
      const { done, value: e } = await current.next();
      if (current !== iterator) return;
      if (done) {
        finished = true;
        playing = false;
        break;
      }
      if (e.type === 'tool-call') {
        phase = 1;
        answers.push([
          'Model',
          e.toolCall.name + '(' + JSON.parse(e.toolCall.arguments).orderId + ')',
        ]);
        break;
      }
      if (e.type === 'tool-result') {
        phase = 2;
        answers.push(['Orders', JSON.parse(e.result.content).status]);
        break;
      }
      if (e.type === 'text') {
        phase = 3;
        answers.push(['Model', e.delta]);
      }
      if (e.type === 'error') {
        phase = 3;
        answers.push([
          'Stopped',
          e.cause?.name === 'AgentMaxStepsExceededError' ? 'Step limit reached' : e.error,
        ]);
      }
    }
    render();
    if (playing) {
      timer = setTimeout(() => {
        if (host.isConnected) {
          void advance().catch((error) => {
            playing = false;
            draw('', error.message);
          });
        } else {
          agent.loop.stop();
          void iterator.return?.();
        }
      }, 1450);
    }
  }
  return async (action) => {
    if (busy) return;
    clearTimeout(timer);
    if (['one', 'two', 'reset'].includes(action)) {
      if (action !== 'reset') max = action === 'one' ? 1 : 2;
      reset();
      render();
      return;
    }
    if (finished) reset();
    if (action === 'play' && playing) {
      playing = false;
      render();
      return;
    }
    playing = action === 'play';
    busy = true;
    try {
      await advance();
    } finally {
      busy = false;
    }
  };
}
function parcel(status) {
  const stage = ['Confirmed', 'Packed', 'Shipped'].indexOf(status);
  const box = path('M0 32L32 0H182L150 32Z', mid, rim) + path('M0 36H150V145H0Z', white, white) +
    path('M154 34l30-30v107l-30 30Z', mid, rim) +
    path('M60 31L91 0H124L93 31Z', stage ? orange : rim) +
    rect(60, 36, 33, 33, stage ? orange : ash) +
    line('M17 127v-24m-7 7 7-7 7 7m8 17v-24m-7 7 7-7 7 7', carbon, 2) +
    repeat(13, (i) => rect(81 + i * 4, 101, i % 2 ? 2 : 1, 21, black));
  return plate(
    'Shipment ' + status,
    207,
    g(140, 13, box) + line('M24 190H456', rule) +
      (stage === 2 ? line('M38 86h72M12 109h84m-45 23h60', orange, 2) : '') +
      repeat(21, (i) => rect(26 + i * 21, 185, 10, 10, i <= stage * 10 ? orange : rule)),
  );
}
function surfaceDesk(draw) {
  let stream;
  return (a) => {
    if (a === 'reset') stream = experiments.trackingStream();
    const { wire, parts, values, finished } = stream.read(a === 'cut');
    const error = parts.find((p) => p.type === 'error');
    const changes = wire.split('\n').filter((l) => l.startsWith('$/status =')).join('');
    draw(
      '<div class="wireRead"><span>A2UI Express</span><code>' + esc(changes) + '</code></div>' +
        parcel(values[1]) +
        `<div class="orderRead"><span>${esc(values[0])}</span><strong>${
          esc(values[1])
        }</strong></div>` +
        '<div class="runKeys">' +
        (finished
          ? labButton('reset', 'Start over')
          : labButton('next', 'Next update') + labButton('cut', 'Cut stream') +
            labButton('reset', 'Reset')) +
        '</div>',
      error
        ? error.error.code + ' · The last complete update stays on screen.'
        : finished
        ? 'The stream closed after the final scan.'
        : 'Try cutting the next update before the closing tag.',
    );
  };
}
function historyDesk(draw) {
  let chat, online, share, n;
  return (a) => {
    if (a === 'reset') {
      chat = experiments.chatSession();
      online = false;
      share = false;
      n = 1;
    }
    if (a === 'sync') {
      chat.replay();
      online = true;
    }
    if (a === 'add' && n < 3) chat.append(++n, online);
    if (a === 'again' && chat.read(false).log.at(-2) !== n) chat.append(n, online);
    if (a === 'share') share = !share;
    const { seq, host, log, history } = chat.read(share);
    const model = history[0].parts[0].modelVisibleData;
    const ticks = log.slice(-4).map((v, i) => {
      const x = 164 + i * 82, dup = log[log.length - Math.min(4, log.length) + i - 1] === v;
      return slab(x, 34, 50, 48, 5, v > seq ? orange : white, white) +
        label(x + 25, 66, pad(v), black, 22, 'middle', true) +
        (dup
          ? label(x + 23, 125, 'Retry', ash, 17)
          : v <= seq
          ? signal(`M${x + 25} 93v52`, a === 'sync') + rect(x, 148, 50, 45, mid, rim) +
            label(x + 25, 178, pad(v), white, 22, 'middle', true)
          : line(`M${x + 25} 97v15m-8 3l16 16m0-16-16 16`, orange, 2));
    }).join('');
    draw(
      plate(
        'Log sequence ' + log.join(', ') + '. Browser through ' + seq,
        218,
        label(3, 64, 'Chat log', white, 22, 'start') +
          label(3, 178, 'Browser', white, 22, 'start') +
          label(3, 205, online ? 'Online' : 'Offline', online ? ash : orange, 17, 'start') + ticks,
      ) +
        '<div class="runKeys">' + (n < 3 ? labButton('add', 'New scan') : '') +
        (online
          ? (log.at(-2) === n ? '' : labButton('again', 'Repeat last'))
          : labButton('sync', 'Reconnect')) +
        labButton('reset', 'Reset') + '</div>' +
        '<div class="labLog">' +
        `<div><span>Browser</span><b>${esc(host.status)} · Bin ${
          esc(host.bin)
        }</b></div><div><span>Model</span><b>${
          esc(model?.status || 'No fields shared')
        }</b></div></div>` + labButton('share', 'Request both fields', share),
      share
        ? 'The warehouse marked /bin as host-only. Only /status can pass.'
        : a === 'again'
        ? 'A repeated sequence adds no second surface.'
        : online
        ? 'The browser has applied sequence ' + seq + '.'
        : 'The browser is offline. Add a scan before reconnecting.',
    );
  };
}
function printDesk(draw) {
  let restricted;
  return (a) => {
    if (a === 'reset' || a === 'private') restricted = true;
    if (a === 'both') restricted = false;
    const m = experiments.mcpDesk(restricted);
    const result = ['model', 'app'].includes(a) ? m.check(a) : '';
    const allowed = result === 'Allowed';
    const x = a === 'model' ? 105 : 375;
    const diagram = plate(
      'Label printer. ' + (result || 'Choose a caller'),
      294,
      [105, 375].map((pt, i) =>
        label(pt, 36, i ? 'App' : 'Model', white, 22) +
        signal(`M${pt} 52v39H240v40`, !!result && x === pt)
      ).join('') +
        slab(138, 132, 204, 86, 9, mid, rim) + rect(155, 169, 170, 13, black) +
        pin(311, 149, result ? orange : ash) +
        (allowed
          ? `<g class="dispense">${rect(173, 174, 134, 107, white)}${
            label(240, 210, 'SO-10480', black, 20, 'middle', true)
          }${repeat(22, (i) => rect(189 + i * 4.7, 228, i % 2 ? 3 : 1, 32, black))}</g>`
          : label(240, 260, result ? 'Blocked' : 'Ready', result ? orange : ash, 23)),
    );
    draw(
      options(
        [['private', 'App only'], ['both', 'App and model']],
        restricted ? 'private' : 'both',
      ) + diagram +
        '<div class="runKeys">' + labButton('model', 'Call as model') +
        labButton('app', 'Call as app') + '</div>' +
        '<div class="labLog"><div><span>Model tools</span><b>' + esc(m.advertised.join(', ')) +
        '</b></div></div>',
      result === 'Allowed'
        ? 'The host allowed the call.'
        : result || 'Try calling print-label from the model.',
    );
  };
}
function skillsDesk(draw) {
  return async (a) => {
    const { catalog, document: skill } = await experiments.skills(a);
    const files = catalog.map(({ id, name, description }, i) => {
      const active = skill?.id === id;
      return g(
        28 + i * 236,
        26,
        slab(0, 0, 190, 119, 7, active ? white : mid, active ? white : rim) +
          rect(0, -9, 74, 9, active ? orange : rim) +
          label(16, 37, name, active ? black : white, 23, 'start') +
          label(16, 70, description, active ? carbon : ash, 17, 'start') +
          line('M16 98h158', active ? rule : rim, 1.5),
      );
    }).join('');
    draw(
      plate('Available skills. Returns and shipping', 184, files) +
        options([['delivery', 'Delivery'], ['refund', 'Refund'], ['missing', 'Billing']], a) +
        '<div class="instructions"><code>' +
        esc(skill ? skill.id + '/SKILL.md' : 'No document loaded') + '</code><p>' +
        esc(skill?.body || 'Choose a task to look up its instructions.') + '</p></div>',
      a === 'reset'
        ? 'Two descriptions loaded.'
        : skill
        ? 'Loaded one skill body.'
        : 'No skill has the billing tag.',
    );
  };
}
function commandView(draw) {
  let run, s, busy = false;
  return async (a) => {
    if (busy) return;
    if (a === 'reset') {
      run = experiments.commandDesk();
      s = { result: 'Ready', units: 0, receipts: 0, audit: 0, outbox: 0, calls: 0 };
    } else {
      busy = true;
      try {
        s = await run(a === 'edit' ? 2 : 1, a === 'fail');
      } finally {
        busy = false;
      }
    }
    const title = {
      reset: 'Reserve one unit',
      fail: 'Transaction rolled back',
      lost: 'Reply lost after commit',
      edit: 'Key already in use',
    }[a] ?? (s.result === 'replayed' ? 'Saved reply returned' : 'Reservation committed');
    const cols = ['Stock', 'Receipt', 'Audit', 'Outbox'].map((name, i) => {
      const v = [s.units, s.receipts, s.audit, s.outbox][i];
      const x = 60 + i * 120;
      return signal(`M${x} 89v37`, s.result === 'applied') +
        (v ? slab(x - 35, 129, 74, 63, 7, white, white) : rect(x - 35, 129, 74, 63, carbon, rule)) +
        label(x + 2, 171, v, v ? black : ash, 30, 'middle', true) + label(x, 239, name, ash, 20);
    }).join('');
    draw(
      '<div class="orderRead"><span>SO-10480</span><strong>' + title + '</strong></div>' +
        plate(
          title,
          264,
          slab(149, 9, 182, 54, 6, mid, rim) +
            label(240, 44, 'orders.reserve', white, 18, 'middle', true) +
            line('M240 74V89H60M240 89H420', rim, 1.5) + cols +
            (a === 'fail' ? line('M16 112H464M233 105l14 14m0-14-14 14', orange, 2) : ''),
        ) +
        '<div class="gauges">' + metric('Handler calls', s.calls) + metric('Commits', s.receipts) +
        '</div><div class="runKeys">' +
        (!s.calls
          ? labButton('fail', 'Fail before commit') + labButton('lost', 'Lose reply')
          : labButton('retry', 'Retry 1 unit') +
            (s.receipts ? labButton('edit', 'Try 2 units') : '') + labButton('reset', 'Reset')) +
        '</div>',
      !s.calls
        ? 'Choose where the request fails.'
        : a === 'lost'
        ? 'The store has a receipt. The caller never received it.'
        : a === 'fail'
        ? 'All four writes rolled back. Try the request again.'
        : s.result === 'replayed'
        ? 'The reply came from the receipt. The handler did not run again.'
        : s.result === 'applied'
        ? 'The handler ran again. All four writes committed together.'
        : s.result,
    );
  };
}
function pushView(draw) {
  let packet, busy = false;
  return async (a) => {
    if (busy) return;
    busy = true;
    let message;
    try {
      if (a === 'reset') packet = await experiments.pushDesk();
      else message = await packet.open(a);
    } finally {
      busy = false;
    }
    const hex = Array.from(packet.body.slice(-24), (v) => v.toString(16).padStart(2, '0')).join('');
    const picture = plate(
      'Encrypted notification for the phone',
      272,
      label(240, 31, 'Encrypted payload', ash, 20) +
        label(240, 64, hex.slice(0, 24) + '…', white, 18, 'middle', true) +
        signal('M240 78v24H108v25', a === 'phone') + signal('M240 78v24H362v25', a === 'laptop') +
        slab(76, 130, 64, 115, 6, mid, a === 'phone' ? orange : rim) +
        rect(81, 136, 54, 97, carbon) + rect(97, 237, 22, 2, ash) +
        slab(274, 134, 174, 100, 6, mid, a === 'laptop' ? orange : rim) +
        rect(280, 140, 162, 88, carbon) + path('M257 244h198l-9 8H248Z', mid, rim) +
        (a === 'phone'
          ? line('M91 183l12 12 21-21', orange, 4)
          : a === 'laptop'
          ? line('M348 170l24 24m0-24-24 24', orange, 4)
          : ''),
    );
    draw(
      picture + '<div class="runKeys">' + labButton('phone', 'Phone') +
        labButton('laptop', 'Laptop') + labButton('reset', 'Re-encrypt') + '</div>',
      a === 'reset'
        ? packet.body.length + ' bytes. Choose a device to open the message.'
        : message === null
        ? 'The laptop’s keys cannot decrypt these bytes.'
        : 'Phone received “' + message + '”',
    );
  };
}
function devDesk(draw) {
  return (a) => {
    const major = a === 'two' ? 2 : 1;
    const { decision, zones } = experiments.consolePanel(major);
    const accepted = decision.outcome === 'accepted';
    draw(
      options([['one', 'Panel v1'], ['two', 'Panel v2']], major === 1 ? 'one' : 'two') +
        plate(
          'DevTools host v1. ' + decision.outcome,
          173,
          slab(15, 46, 136, 76, 7, white, white) + label(83, 91, 'Panel v' + major, black, 23) +
            signal('M151 84H330', accepted) +
            label(240, 63, accepted ? 'Accepted' : 'Mismatch', accepted ? ash : orange, 19) +
            (accepted
              ? line('M315 72l13 12-13 12', orange, 2)
              : line('M231 75l18 18m0-18-18 18', orange, 3)) +
            slab(338, 46, 133, 76, 7, mid, rim) + label(404, 91, 'Host v1', white, 23),
        ) +
        '<details class="evidence"><summary>Console zones (' + zones.length + ')</summary><p>' +
        zones.map(esc).join('<br>') + '</p></details>',
      accepted
        ? 'The host accepts the panel’s contract. It can now check the target zone.'
        : 'The host excludes this panel. It supports major ' +
          decision.diagnosis.hostMajors.join(', ') + '.',
    );
  };
}
function apiDesk(draw) {
  return async (a) => {
    const { path, operation } = apiRoute();
    const signed = a === 'customer' || a === 'operator';
    const code = !signed ? 401 : await orderExamples.access(a) ? 200 : 403;
    draw(
      `<div class="method"><b>POST</b><code>${esc(path)}</code></div>` +
        options([['reset', 'Guest'], ['customer', 'Customer'], ['operator', 'Operator']], a) +
        '<div class="labLog"><div><span>Role required</span><b>' +
        esc(operation['x-netscript-roles'].join(', ')) + '</b></div><div><span>Response</span><b>' +
        code + ' ' + ({ 401: 'Unauthorized', 403: 'Forbidden', 200: 'OK' })[code] +
        '</b></div></div>' +
        `<button class="captureRef" data-zoom><img src="${assets.scalar}" alt="Scalar reference for POST ${
          esc(path)
        }"><span>Inspect Scalar reference ↗</span></button><dialog id="capture-view"><form method="dialog"><button>Close ×</button></form><img src="${assets.scalar}" alt="Generated Scalar reference for order confirmation"></dialog>` +
        apiReference(),
      code === 200
        ? 'The operator passes the contract check.'
        : signed
        ? 'The customer is signed in but lacks the operator role.'
        : 'Sign in before confirming the order.',
    );
  };
}
const labs = {
  runs: [
    runDesk,
    'The browser runs the MCP list_runs and get_run handlers against two sample spans and their logs. They only read this fixture. They cannot retry a job.',
  ],
  keys: [
    keyDesk,
    'The SDK builds the query keys. A Map stands in for the cache and the order data is local. Region is part of the input. Access control still runs on the server.',
  ],
  assistant: [
    agentDesk,
    'NetScript runs the loop and the order tool here. A scripted provider makes the same two model calls reproducible. No API key is needed.',
  ],
  surface: [
    surfaceDesk,
    'The Express parser reads seven characters at a time. The labels come from two Text components in the surface store. The parcel is drawn by the tour.',
  ],
  chat: [
    historyDesk,
    'The Fresh adapter folds a local log of A2UI chunks. Reconnect rebuilds a surface in memory. The server and network are simulated.',
  ],
  mcpapps: [
    printDesk,
    'The host filters tool listings and checks the caller. Printing is simulated. Visibility does not replace user authorization.',
  ],
  skills: [
    skillsDesk,
    'The NetScript skill loader lists, matches and loads two local Markdown fixtures.',
  ],
  commands: [
    commandView,
    'The command executor writes to its in-memory test store. The tour throws before commit or discards the reply after commit. The outbox entry records the intent to publish.',
  ],
  push: [
    pushView,
    'Web Crypto generates two temporary subscriptions. The Web Push adapter encrypts and decrypts locally. No push service receives a message.',
  ],
  console: [
    devDesk,
    'The DevTools package negotiates a sample plugin contract against the available version. The panel and host illustrate that check.',
  ],
  api: [
    apiDesk,
    'The Scalar image comes from the bundled renderer and the downloadable OpenAPI document. The local authorizer checks signed-in roles. The guest and HTTP responses are simulated.',
  ],
};
function keyDesk(draw) {
  const cache = new Map();
  return (action) => {
    if (action === 'reset') cache.clear();
    const region = action === 'reset' ? 'CH' : action;
    const key = orderExamples.key(region);
    const fingerprint = JSON.stringify(key);
    const hit = cache.has(fingerprint);
    cache.set(fingerprint, region);
    const slots = ['CH', 'FR'].map((id, i) => {
      const x = 34 + 242 * i;
      const exists = [...cache.values()].includes(id);
      return signal(`M240 84V106H${x + 87}v26`, region === id) +
        (exists
          ? slab(x, 136, 174, 82, 8, id === region ? white : mid, rim)
          : rect(x, 136, 174, 82, carbon, rule)) +
        label(x + 87, 169, id, id === region ? black : ash, 22, 'middle', true) +
        label(
          x + 87,
          200,
          exists ? 'SO-10480' : 'Empty',
          id === region ? black : ash,
          17,
          'middle',
          true,
        );
    }).join('');
    draw(
      plate(
        'Orders cache. ' + cache.size + ' keys',
        250,
        label(240, 32, key[0].join('.'), white, 24, 'middle', true) +
          label(240, 65, 'region = ' + region, orange, 18, 'middle', true) + slots,
      ) +
        '<div class="runKeys">' + labButton('CH', 'Read CH') + labButton('FR', 'Read FR') +
        labButton('reset', 'Reset') + '</div>' +
        '<div class="instructions"><code>' + esc(fingerprint) + '</code></div>',
      (hit ? 'Cache hit. ' : 'New entry. ') + cache.size +
        (cache.size === 1 ? ' key for this order.' : ' keys for this order.'),
    );
  };
}

// Keep tool output separate from the menu of operations the reader can request.
function runDesk(draw) {
  let filter = 'all', revision = 0;
  return async (action) => {
    const rev = ++revision;
    if (action === 'reset' || action === 'all') filter = 'all';
    if (action === 'failed') filter = action;
    const input = filter === 'all' ? { limit: 10 } : { status: filter, limit: 10 };
    const result = await runTools.list_runs(input);
    if (!result.ok) throw Error(result.error.message);
    const runs = result.value.runs;
    const id = action === 'missing' ? 'job-00' : action.startsWith('job-') ? action : null;
    let detail = '', caption = 'Select a run to inspect its trace.';
    if (id) {
      const response = await runTools.get_run({ id });
      const request = '<code>get_run(' + esc(JSON.stringify({ id })) + ')</code>';
      if (response.ok) {
        const { spans, logs, errorMessage } = response.value;
        detail = request + spans.map((s) =>
          `<div class="orderRead"><strong>${
            esc(s.name)
          }</strong><span>${s.durationMs} ms</span></div>`
        ).join('') +
          logs.map((l) =>
            `<p><code>${esc(l.severity)}</code> ${esc(l.message)}</p>`
          ).join('');
        caption = errorMessage || 'This run completed without an error span.';
      } else {
        detail = request;
        caption = response.error.code + ' · ' + response.error.message;
      }
    }
    if (rev !== revision) return;
    const list = runs.map((r) =>
      `<button class="runItem" data-act="${esc(r.id)}" aria-pressed="${r.id === id}"><code>${
        esc(r.id)
      }</code><span>${esc(r.name)}</span><span>${esc(r.status)}</span></button>`
    ).join('');
    draw(
      options([['all', 'Recent runs'], ['failed', 'Failed only']], filter) +
        `<div class="consoleLog"><code>list_runs(${
          esc(JSON.stringify(input))
        })</code>${list}${detail}</div>` + labButton('missing', 'Try a missing ID'),
      caption,
    );
  };
}

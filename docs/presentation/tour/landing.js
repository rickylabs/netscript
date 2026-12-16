// The browser runs the same examples as the two focused Deno tests.
(() => {
  const $ = (selector) => document.querySelector(selector);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const quiet = () => reduce.matches || document.body.classList.contains('suspended');
  const lookup = $('[data-lookup]');
  lookup.querySelector('[data-customer]').click();
  function pressed(button) {
    for (const el of button.parentElement.querySelectorAll('button')) {
      el.setAttribute('aria-pressed', String(el === button));
    }
  }
  const { checkout, access, hooks } = globalThis.orderExamples;
  const journey = $('.journey');
  for (const button of journey.querySelectorAll('button')) {
    button.onclick = () => {
      pressed(button);
      const saga = { state: structuredClone(checkout.initialState) };
      const placed = { type: 'OrderPlaced', payload: { id: 'SO-10480' } };
      const [timer] = checkout.handlers.get(placed.type)(saga, placed);
      const message = button.dataset.outcome === 'paid'
        ? { type: 'PaymentReceived', payload: placed.payload }
        : timer.message;
      const [effect] = checkout.handlers.get(message.type)(saga, message);
      if (effect.kind === 'compensate') {
        checkout.compensations.get(effect.message.type)(saga, effect.message);
      }
      const outcome = saga.state.status;
      journey.dataset.outcome = outcome;
      for (const line of document.querySelectorAll('#workflow [data-event]')) {
        line.classList.toggle(
          'taken',
          line.dataset.event === message.type ||
            effect.kind === 'compensate' && line.dataset.event === effect.message.type,
        );
      }
      const path = journey.querySelector('path.' + outcome);
      const spark = journey.querySelector('.spark');
      spark.setAttribute('d', path.getAttribute('d'));
      if (!quiet()) {
        spark.animate([{ strokeDashoffset: 14 }, { strokeDashoffset: -100 }], {
          duration: 960,
          easing: 'ease-out',
        });
      }
      journey.querySelector('output').textContent = outcome === 'paid'
        ? 'Payment completes the order. The timer has no effect.'
        : 'After 15 minutes, ReleaseStock marks the order cancelled.';
    };
  }
  journey.querySelector('button').click();
  for (const file of document.querySelectorAll('#workflow [data-file]')) {
    file.addEventListener('selected', () => {
      for (const panel of document.querySelectorAll('.fulfilment [data-path]')) {
        panel.hidden = panel.dataset.path !== file.dataset.file;
      }
    });
  }
  for (let retry = 0; retry < 5; retry++) {
    const wait = 2 ** retry;
    const step = document.createElement('div');
    step.style.setProperty('--wait', wait);
    step.innerHTML = '<span>' + wait + ' s</span><i></i><span>Retry ' + (retry + 1) + '</span>';
    $('.backoff').append(step);
  }

  // Illustrative timing and operation order from the approved trace design.
  const spans = [
    [
      'web',
      'POST /orders/SO-10480',
      0,
      45,
      'The web app submits the order and waits for confirmation.',
    ],
    [
      'rpc',
      'orders.confirm',
      8,
      31,
      'The orders service checks the request and calls the command handler.',
    ],
    ['command', 'command.execute', 16, 20, 'The handler records the order and its outgoing event.'],
    ['queue', 'queue.publish', 38, 7, 'The queue accepts OrderPlaced for the fulfilment worker.'],
    ['saga', 'order-fulfilment', 49, 18, 'The saga starts the 15-minute payment timer.'],
    ['task', 'score-risk', 70, 39, 'The worker calls the Python risk task.'],
    ['job', 'send-receipt', 110, 28, 'The mail worker sends the receipt after payment.'],
    ['sse', '/orders/SO-10480', 140, 10, 'The order feed delivers the update to the browser.'],
  ];
  const exampleFor = { rpc: 'orders.ts', saga: 'saga.ts', task: 'task.ts', job: 'job.ts' };
  const link = $('.span-detail a');
  // Make the original read-only excerpt addressable, including a reload on a hidden tab.
  function reveal(id) {
    const target = document.getElementById(id);
    if (!target?.matches('.sources pre')) return;
    target.closest('[data-file]').dispatchEvent(new Event('showfile'));
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center', behavior: 'instant' });
  }
  link.onclick = () => reveal(link.hash.slice(1));
  globalThis.addEventListener('hashchange', () => reveal(location.hash.slice(1)));
  if (location.hash.startsWith('#example-')) reveal(location.hash.slice(1));
  const list = $('.span-list');
  for (const [service, label, start, ms, detail] of spans) {
    const row = document.createElement('button');
    row.dataset.service = service;
    row.style.setProperty('--start', start / 150 * 100 + '%');
    row.style.setProperty('--duration', ms / 150 * 100 + '%');
    row.innerHTML = '<span><small>' + service + '</small><code>' + label +
      '</code></span><i><b></b></i><span>' + ms + ' ms</span>';
    row.setAttribute('aria-pressed', 'false');
    row.onclick = () => {
      pressed(row);
      $('.span-detail code').textContent = service + '  ' + start + '–' + (start + ms) + ' ms';
      $('.span-detail span').textContent = detail;
      const file = exampleFor[service];
      link.hidden = !file;
      if (file) {
        link.href = '#example-' + file;
        link.textContent = file + ' ↑';
      }
    };
    row.onkeydown = (e) => {
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      const next = e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling;
      e.preventDefault();
      next?.focus();
      next?.click();
    };
    list.append(row);
  }
  list.children[4].click();
  const replay = $('.replay-panel');
  for (const el of document.querySelectorAll('#updates [data-file]')) {
    el.addEventListener('selected', () => {
      replay.hidden = replay.nextElementSibling.hidden = el.dataset.file !== 'stream.ts';
      $('.schedule-clock').hidden = el.dataset.file !== 'schedule.ts';
      $('.inbound').hidden = el.dataset.file !== 'webhook.ts';
      $('.distribution').hidden = el.dataset.file !== 'notice.ts';
    });
  }
  for (const b of document.querySelectorAll('.inbound button')) {
    b.onclick = () => {
      pressed(b);
      const invalid = !!b.previousElementSibling;
      $('.inbound').classList.toggle('rejected', invalid);
      result(
        $('.inbound'),
        invalid ? 'Signature rejected' : 'Receipt queued',
        invalid ? '0 jobs' : 'workers.mail / send-receipt',
      );
    };
  }
  let attempt = 0;
  async function authorize(role) {
    const n = ++attempt;
    const allowed = await access(role);
    if (attempt !== n) return;
    result(
      $('.api-panel'),
      allowed ? '200 OK' : '403 Forbidden',
      allowed
        ? JSON.stringify({ id: 'SO-10480', status: 'confirmed', total: 342.5 }, null, 2)
        : 'Viewer / Handler skipped',
    );
  }
  authorize('operator');
  function result(target, heading, detail) {
    target.querySelector('output strong').textContent = heading;
    target.querySelector('output code').textContent = detail;
  }
  const reads = $('.requests');
  for (let i = 0; i < 100; i++) reads.append(document.createElement('i'));
  let run = 0;
  async function burst(count) {
    const id = ++run;
    const group = globalThis.orderExamples.createSingleflight({
      softTtlMs: 500,
      staleWhileRevalidateMs: 2000,
    });
    const keys = Array.from({ length: 100 }, (_, i) => String(i % count));
    const starts = new Set();
    const pending = keys.map((key, i) =>
      group.do('orders:summary:' + key, async () => {
        starts.add(i);
        await Promise.resolve();
        return key;
      })
    );
    await Promise.all(pending);
    if (run !== id) return;
    for (const [i, mark] of Array.from(reads.children).entries()) {
      mark.classList.toggle('origin', starts.has(i));
      if (!quiet()) {
        mark.animate([{ opacity: .2 }, { opacity: 1 }], {
          duration: 270,
          delay: Math.floor(i / 10) * 36,
          fill: 'backwards',
        });
      }
    }
    result(
      $('.cache-panel'),
      starts.size + ' loader' + (starts.size === 1 ? '' : 's'),
      (100 - starts.size) + ' joined',
    );
  }
  burst(1);
  // Buffer data frames until the control frame advances the committed offset.
  const track = $('.stream-track');
  const stream = $('.replay-panel');
  let timer;
  function feed(mode) {
    clearTimeout(timer);
    let offset = 42, pending = [];
    const history = [41, 42, 43, 44, 45];
    const events = mode === 0
      ? [43, 'drop']
      : mode === 1
      ? ['resume', 43, 44, 45, 'commit']
      : ['revoked'];
    function advance() {
      const event = events.shift();
      if (typeof event === 'number') pending.push(event);
      if (event === 'commit') {
        offset = pending.at(-1);
        pending = [];
      }
      if (event === 'drop') pending = [];
      const rows = ['Stream', 'Buffer', 'Page'].map((name, i) => {
        const row = document.createElement('div');
        row.append(name);
        for (const n of history) {
          const el = document.createElement('span');
          const visible = !i || (i === 1 ? pending.includes(n) : n <= offset);
          if (visible) {
            el.textContent = n;
            el.className = 'present';
          }
          if (i === 1 && n === 43 && event === 'drop') {
            el.className = 'lost';
            el.textContent = n;
          }
          if (n === event) el.classList.add('receiving');
          row.append(el);
        }
        return row;
      });
      track.replaceChildren(...rows);
      const detail = {
        drop: '43 arrived without its commit',
        resume: 'Last-Event-ID 42',
        commit: '43, 44 and 45 released together',
        revoked: 'Access revoked / No replay',
      };
      result(
        stream,
        event === 'revoked' ? 'Subscription closed' : 'Last commit ' + offset,
        detail[event] ?? 'Buffered ' + event,
      );
      if (events.length) {
        if (quiet()) advance();
        else timer = setTimeout(advance, 540);
      }
    }
    advance();
  }
  feed(0);
  for (const group of document.querySelectorAll('[data-scenario]')) {
    const target = group.closest('.instrument');
    group.querySelectorAll('button').forEach((button, index) => {
      button.onclick = () => {
        pressed(button);
        target.dataset.state = index;
        switch (group.dataset.scenario) {
          case 'stream':
            feed(index);
            break;
          case 'cache':
            burst([1, 2, 10][index]);
            break;
          case 'access':
            authorize(index ? 'viewer' : 'operator');
            break;
        }
      };
    });
  }
  const install = $('#install');
  const { services, frontend } = hooks.contributions;
  $('.ports [data-addon]').textContent = services[0].name;
  $('.plugin-demo header code').textContent = hooks.name;
  $('#plugins .legend').textContent = services[0].entrypoint + ' + ' + frontend.export;
  const response = $('#secret-response');
  const pluginLegend = $('#plugins .legend');
  const installLegend = pluginLegend.textContent;
  for (const file of document.querySelectorAll('#plugins [data-file]')) {
    file.addEventListener('selected', () => {
      const settings = file.dataset.file === 'settings.ts';
      $('#installed-services').hidden = install.hidden = settings;
      response.hidden = !settings;
      pluginLegend.textContent = settings ? 'Webhook settings / signingKey' : installLegend;
    });
  }
  response.querySelectorAll('button').forEach((b, i) => {
    b.onclick = () => {
      pressed(b);
      const handle = globalThis.orderExamples.createRedactedSecretHandle(i === 0);
      response.querySelector('pre').textContent = JSON.stringify(handle, null, 2);
    };
  });
  response.querySelector('button').click();
  install.onclick = () => {
    const active = install.getAttribute('aria-pressed') !== 'true';
    install.setAttribute('aria-pressed', String(active));
    install.textContent = active ? 'Remove plugin' : 'Install plugin';
    for (const el of document.querySelectorAll('[data-addon]')) el.hidden = !active;
    $('.endpoint:last-child').hidden = active;
  };
  $('[data-themes]').addEventListener('click', () => {
    $('#preset').textContent = 'netscript ui:apply --preset ' +
      $('.screen').getAttribute('src').split('/').pop().split('--')[0];
  });
})();

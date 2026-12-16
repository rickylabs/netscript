// A local simulation. Mail delivery and network delays are illustrative.
// The backoff function is bundled from plugin-workers-core with the example.
globalThis.deliveryLab = function (k, host, caption) {
  const mail = k === 'jobs';
  const source = orderScene(k, mail ? 2 : 42).layers;
  const parts = new Map(source.map((l) => [l.name, l]));
  const pick = (...keys) => keys.map((name) => ({ ...parts.get(name), tracks: {} }));
  const ink = (
    s,
    x,
    y,
    size = 22,
    c = 'ink',
    a = 'start',
    type = 'label',
  ) => [s, x, y, size, c, type, a];
  const layer = (x, y, paths = [], text = []) => ({ name: 'Live', x, y, paths, text, tracks: {} });
  const status = (message) => {
    if (caption && caption.textContent !== message) caption.textContent = message;
  };
  const move = matchMedia('(prefers-reduced-motion: reduce)');
  host.innerHTML =
    '<div class="lab-tools"><button class="next" type="button"></button><button class="fault" type="button"></button>' +
    (mail ? '' : '<button class="save" type="button">Save</button>') +
    '</div><svg viewBox="0 0 600 466" role="img"></svg><div class="tally"></div>';
  const svg = host.querySelector('svg'),
    action = host.querySelector('.next'),
    switcher = host.querySelector('.fault'),
    save = host.querySelector('.save'),
    tally = host.querySelector('.tally');
  let online = !mail, elapsed = 0, active = null, previous, raf;
  const travel = mail ? 1.12 : .84;
  let attempts = [], remaining = 0, finished = false;
  let latest = 42, received = 42, saved = 42, queue = [], repeats = 0, sends = 0;
  const names = ['Paid', 'Packed', 'Shipped', 'Delivered'];
  let clockText, progress;
  const launch = () => {
    if (!active && !remaining) {
      if (mail) { if (!finished) active = { t: 0 }; }
      else if (online && queue.length) active = { t: 0, id: queue.shift() };
    }
  };
  function render() {
    let list = [];
    if (mail) {
      list = pick(
        'Order confirmed',
        'Hairline',
        'Mail route',
        'Receipt printer',
        'Mail server',
        'Stations',
      );
      action.textContent = finished
        ? 'Send again'
        : remaining
        ? 'Retry queued'
        : active
        ? 'Sending'
        : 'Send receipt';
      action.disabled = !finished && !!(remaining || active);
      switcher.textContent = online ? 'Reject mail' : 'Accept mail';
      switcher.setAttribute('aria-label', online ? 'Reject incoming mail' : 'Accept incoming mail');
      list.push(
        layer(511, 71, [], [
          ink(online ? 'Accepting' : 'Rejecting', 0, 0, 22, online ? 'muted' : 'active', 'middle'),
        ]),
      );
      if (attempts.length) {
        const success = attempts.at(-1).ok;
        list.push(...pick(success ? 'Mail response 3' : 'Mail response 1'));
        if (remaining) list.push(...pick('Return path'));
      }
      for (let j = 0; j < 6; j++) {
        const a = attempts[j], x = 12 + 98 * j;
        const col = a
          ? (a.ok ? 'ink' : 'muted')
          : active && j === attempts.length
          ? 'signal'
          : 'rule';
        list.push(
          layer(x, 350, [['M0 0h85v3H0Z', col]], [
            ink('0' + (j + 1), 0, 15, 20, 'muted', 'start', 'mono'),
            ink(
              a
                ? (a.ok ? 'Sent' : a.delay ? '+' + a.delay + ' s' : 'Failed')
                : active && j === attempts.length
                ? '…'
                : '—',
              0,
              50,
              23,
              a && !a.ok ? 'active' : 'ink',
            ),
          ]),
        );
      }
      tally.textContent = attempts.length + ' of 6 attempts';
      if (remaining) {
        const x = 12 + 98 * (attempts.length - 1);
        list.push(layer(x, 346, [['M0 0H85V8H0Z', 'signal']]));
      }
    } else {
      list = pick('Server and browser', 'Stream rail', 'Status rule');
      for (let j = 0; j < 4; j++) {
        const id = 42 + j, top = 76 + 79 * j;
        if (id <= latest) list.push(...pick('Event ' + id));
        else {list.push(
            layer(22, top, [['M0 0H208V56H0Z', '', 'rule', 1.5]], [
              ink(names[j], 66, 14, 22, 'rim'),
            ]),
          );}
        if (id <= latest) {
          if (!online && id > received) list.push({ ...pick('Not delivered 44')[0], y: top + 10 });
          else list.push(...pick('Offset ' + id));
        }
        list.push(...pick('Browser slot ' + id));
        if (id <= received) {
          list.push(
            ...pick(j === 0 ? 'Already applied' : j === 1 ? 'Received 43' : 'Applied ' + id),
          );
        }
      }
      list.push({ ...pick('Saved position')[0], y: 76 + (saved - 42) * 79 });
      list.push(
        layer(12, 416, [], [
          ink(online ? 'Connected' : 'Offline', 0, 0, 24, online ? 'ink' : 'active'),
          ink('Saved ' + saved, 576, 0, 22, 'muted', 'end', 'mono'),
        ]),
      );
      action.textContent = latest < 45 ? 'Send ' + (latest + 1) : 'Reset';
      switcher.textContent = online ? 'Disconnect' : 'Reconnect';
      save.disabled = saved === received;
      save.textContent = 'Save ' + received;
      tally.textContent = sends + ' received / ' + repeats + ' repeated';
    }
    if (active) {
      const shape = mail ? 'Send 1' : 'Replay ' + active.id;
      list.push(...pick(shape));
    }
    svg.setAttribute(
      'aria-label',
      tally.textContent + ', ' +
        (mail
          ? 'server ' + (online ? 'accepting' : 'rejecting')
          : online
          ? 'connected'
          : 'offline'),
    );
    artwork({ layers: list, duration: 1 }, svg);
    progress = active || remaining ? svg.lastElementChild.firstElementChild : null;
    if (active && move.matches) progress.style.transform = 'translateX(' + (mail ? 77 : 37) + 'px)';
    const timing = document.createElement('span');
    tally.append(timing);
    clockText = timing;
    updateTime();
  }
  function updateTime() {
    const stamp = mail
      ? (remaining ? 'Retry in ' + remaining.toFixed(1) + ' s' : elapsed.toFixed(1) + ' s')
      : (latest - saved) + ' unsaved';
    if (clockText.textContent !== stamp) clockText.textContent = stamp;
  }
  function tick(t) {
    const dt = previous === undefined ? 0 : Math.max(0, Math.min(.1, (t - previous) / 1000));
    previous = t;
    elapsed += dt;
    if (remaining > 0) {
      remaining = Math.max(0, remaining - dt);
      if (!move.matches) {
        progress.style.transform = 'scaleX(' + (1 - remaining / attempts.at(-1).delay) + ')';
      }
      if (!remaining) {
        launch();
        render();
        status('Retrying the same receipt.');
      }
    } else if (active) {
      active.t += dt;
      const u = Math.min(1, active.t / travel);
      if (!move.matches) {
        progress.style.transform = 'translateX(' + ((mail ? 154 : 74) * u * u * (3 - 2 * u)) +
          'px)';
      }
      if (u === 1) {
        if (mail) {
          finished = online || attempts.length === 5;
          remaining = finished
            ? 0
            : globalThis.orderExamples.receiptDelay(attempts.length + 1) / 1000;
          attempts.push({ ok: online, delay: remaining });
          status(
            online
              ? 'Delivered on attempt ' + attempts.length + '. Checkout ran once.'
              : finished
              ? 'All six attempts failed. The retry budget is exhausted.'
              : 'Rejected. The worker waits ' + remaining +
                (remaining === 1 ? ' second.' : ' seconds.'),
          );
        } else {
          const id = active.id;
          sends++;
          if (id <= received) {
            repeats++;
            status('Update ' + id + ' arrived again. The order already has this update.');
          } else {
            received = id;
            status('Received ' + id + '. Save the offset or disconnect to replay it.');
          }
        }
        active = null;
        launch();
        render();
      }
    }
    updateTime();
    if (remaining || active) raf = requestAnimationFrame(tick);
    else previous = undefined;
  }
  function run() {
    cancelAnimationFrame(raf);
    render();
    if (active || remaining) raf = requestAnimationFrame(tick);
    else previous = undefined;
  }
  function reset() {
    active = null;
    remaining = 0;
    elapsed = 0;
    attempts = [];
    finished = false;
    saved = latest = received = 42;
    queue = [];
    repeats = sends = 0;
  }
  action.onclick = () => {
    if (mail) {
      if (finished) reset();
      launch();
      status('The worker sent the receipt. Waiting for a response.');
    } else if (latest === 45) {
      reset();
      online = true;
      status('The browser has saved update 42.');
    } else {
      latest++;
      if (online) {
        queue.push(latest);
        launch();
        status('Sending update ' + latest + '.');
      } else status('The server kept update ' + latest + '. Reconnect to receive it.');
    }
    run();
  };
  switcher.onclick = () => {
    online = !online;
    if (mail) {
      status(
        online
          ? 'The mail server will accept the next delivery.'
          : 'The mail server will reject the next delivery.',
      );
    } else if (online) {
      queue = Array.from({ length: latest - saved }, (_, j) => saved + j + 1);
      status(
        queue.length
          ? 'Resuming after ' + saved + '. The server sends ' + queue[0] + ' first.'
          : 'The browser is up to date.',
      );
      launch();
    } else {
      active = null;
      queue = [];
      status('Disconnected. The browser will resume after ' + saved + '.');
    }
    run();
  };
  if (save) {
    save.onclick = () => {
      saved = received;
      status('Saved ' + saved + '. Replay will start after this update.');
      run();
    };
  }
  if (mail) status('Send the receipt. Let the server reject it twice, then accept mail.');
  else status('Send 43. Once it arrives, disconnect without saving it.');
  run();
  return () => cancelAnimationFrame(raf);
};

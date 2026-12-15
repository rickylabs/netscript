for (const group of document.querySelectorAll('[data-switch], [data-themes]')) {
  group.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    for (const item of group.querySelectorAll('button')) {
      item.setAttribute('aria-pressed', String(item === button));
    }
    const key = group.dataset.switch;
    if (key) {
      for (const panel of document.querySelectorAll('[data-' + key + ']')) {
        panel.hidden = panel.dataset[key] !== button.dataset.value;
      }
    } else {
      const image = document.querySelector('.screen');
      const name = button.textContent.trim();
      image.src = '../assets/' + name.toLowerCase().replace(' ', '-') +
        '--dark.png';
      image.alt = 'Northwind Orders in ' + name;
    }
  });
}

const lookup = document.querySelector('[data-lookup]');
const result = document.querySelector('#result');
const code = document.querySelector('[data-demo]');
const isTool = code?.dataset.demo === 'ai';
let customer = 'C-17';

async function showOrder() {
  const viewer = customer;
  const order = globalThis.orderExamples
    ? await globalThis.orderExamples.lookup(viewer)
    : viewer === 'C-17'
    ? { status: 'Confirmed' }
    : null;
  if (viewer !== customer) return;
  const matched = !!order;
  lookup.toggleAttribute('data-empty', !matched);
  const status = matched ? order.status : 'No match';
  lookup.querySelector('[data-session]').textContent = customer;
  lookup.querySelector('[data-count]').textContent = matched
    ? '1 matching order'
    : '0 matching orders';
  lookup.querySelector('[data-output]').textContent = status;
  lookup.querySelector('[data-payload]').textContent = matched
    ? '{ "status": "Confirmed" }'
    : 'null';
  if (isTool) {
    result.textContent = status;
    document.querySelector('[data-caller]').textContent = 'Customer ' +
      customer;
  }
}

for (const button of document.querySelectorAll('[data-customer]')) {
  button.onclick = () => {
    customer = button.dataset.customer;
    for (const other of lookup.querySelectorAll('button')) {
      other.setAttribute('aria-pressed', String(button === other));
    }
    showOrder();
  };
}
if (isTool) setupDemo();
function setupDemo() {
  const replay = document.querySelector('#replay');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const source = code.textContent;
  const split = source.indexOf('  .server');
  const base = source.slice(0, split);
  const prefix = '  .server(';
  const suffix = source.slice(split + prefix.length);
  let timer;
  function draw(value, hint, status) {
    const typed = document.createElement('i');
    typed.textContent = value;
    const info = document.createElement('span');
    info.className = 'hint';
    info.textContent = hint;
    code.replaceChildren(base, typed, '\n', info);
    if (result.textContent !== status) result.textContent = status;
  }
  function finish() {
    observer.disconnect();
    clearTimeout(timer);
    draw(prefix + suffix, '', '');
    showOrder();
    code.style.minHeight = '';
    replay.textContent = 'Replay ↻';
  }
  function play() {
    clearTimeout(timer);
    let i = 0;
    code.style.minHeight = code.getBoundingClientRect().height + 'px';
    replay.textContent = 'Skip →';
    function step() {
      if (i === prefix.length + suffix.length) return finish();
      i++;
      const prompt = i === prefix.length;
      draw(
        (prefix + suffix).slice(0, i),
        prompt ? ' orderId: string' : '',
        prompt ? 'Checking the order ID' : 'Waiting for lookup',
      );
      timer = setTimeout(step, prompt ? 1100 : 10);
    }
    step();
  }
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    observer.disconnect();
    if (!reduce.matches && !code.dataset.interacted) play();
  }, { threshold: 0.45 });
  finish();
  observer.observe(code);
  replay.onclick = () => {
    observer.disconnect();
    if (replay.textContent.startsWith('Skip')) finish();
    else play();
  };
  reduce.addEventListener('change', finish);
}
const route = document.querySelector('.route');
if (route && !document.querySelector('.landing')) {
  const status = document.querySelector('#status');
  let pending;
  for (const button of document.querySelectorAll('[data-charge]')) {
    button.onclick = () => {
      clearTimeout(pending);
      const paid = button.dataset.charge === 'success';
      const steps = [
        'Stock reserved',
        paid ? 'Payment accepted' : 'Payment failed',
        paid ? 'Order confirmed' : 'Stock released',
      ];
      route.replaceChildren(...steps.map((text) => {
        const step = document.createElement('span');
        step.textContent = text;
        return step;
      }));
      function show(i) {
        route.children[i].className = 'active';
        status.textContent = steps[i];
        if (i < 2) {
          pending = setTimeout(
            () => show(i + 1),
            matchMedia('(prefers-reduced-motion: reduce)').matches ||
              document.body.classList.contains('suspended')
              ? 0
              : 680,
          );
        }
      }
      show(0);
    };
  }
}

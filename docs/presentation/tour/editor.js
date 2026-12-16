// The build resolves Quick Info against the workspace. Tokens stay ordinary,
// selectable text, including when the tour is opened from disk.
(() => {
  const node = (tag, cls, text) => {
    const el = document.createElement(tag);
    el.className = cls;
    if (text) el.textContent = text;
    return el;
  };
  const info = new WeakMap();
  const tip = node('div', 'signature');
  tip.id = 'ts-info';
  tip.role = 'tooltip';
  tip.hidden = true;
  const signature = node('code', '');
  const prose = node('div', '');
  tip.append(signature, prose);
  document.body.append(tip);
  let active, timer;
  function dismiss() {
    clearTimeout(timer);
    if (!active) return;
    active.classList.remove('inspected');
    active.removeAttribute('aria-describedby');
    active.closest('pre').removeAttribute('aria-describedby');
    active = null;
    tip.hidden = true;
  }
  function later() {
    clearTimeout(timer);
    timer = setTimeout(dismiss, 190);
  }
  function position() {
    if (!active) return;
    const r = active.getBoundingClientRect();
    const box = active.closest('pre').getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight || r.right < box.left || r.left > box.right) {
      return dismiss();
    }
    const x = Math.max(10, Math.min(innerWidth - tip.offsetWidth - 10, r.left - 12));
    const y = r.top > tip.offsetHeight + 16 ? r.top - tip.offsetHeight - 8 : r.bottom + 8;
    tip.style.left = x + 'px';
    tip.style.top = Math.max(6, Math.min(innerHeight - tip.offsetHeight - 6, y)) + 'px';
  }
  function show(token) {
    dismiss();
    active = token;
    const [type, doc] = info.get(token);
    // Use the same palette for the TypeScript signature and the source.
    signature.replaceChildren();
    const parts = type.split(
      /("[^"\n]*"|'[^'\n]*'|\b(?:true|false|number|boolean|string|readonly|void|unknown|undefined|never|const|type)\b|\b[A-Z]\w*\b)/g,
    );
    parts.forEach((part, i) => {
      if (i % 2 === 0) signature.append(part);
      else {signature.append(
          node('span', /^["']/.test(part) ? 'string' : /^[A-Z]/.test(part) ? 'type' : 'kw', part),
        );}
    });
    prose.hidden = !doc;
    prose.textContent = doc ?? '';
    active.classList.add('inspected');
    token.setAttribute('aria-describedby', tip.id);
    tip.hidden = false;
    tip.scrollTop = 0;
    position();
  }
  tip.onpointerenter = () => clearTimeout(timer);
  tip.onpointerleave = (e) => {
    if (e.pointerType === 'mouse') later();
  };
  document.addEventListener('pointerdown', (e) => {
    if (!tip.contains(e.target) && !info.has(e.target)) dismiss();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') dismiss();
  });
  document.addEventListener('scroll', (e) => {
    if (e.target !== tip) position();
  }, true);
  globalThis.addEventListener('resize', position);
  function highlight(file) {
    const pre = file.querySelector('pre');
    const source = pre.textContent;
    const data = globalThis.tourSymbols?.[file.dataset.file];
    if (!data || source.length !== data.length) return;
    pre.id = 'example-' + file.dataset.file.replaceAll(' ', '-');
    const fragment = document.createDocumentFragment();
    const symbols = [];
    let end = 0;
    for (const [start, len, tag, type, doc] of data.tokens) {
      const token = node('span', 'tok ' + tag, source.slice(start, start + len));
      if (tag === 'string' && len <= 26) token.classList.add('compact');
      fragment.append(source.slice(end, start), token);
      end = start + len;
      if (!type) continue;
      symbols.push(token);
      info.set(token, [type, doc]);
      token.classList.add('typed');
    }
    fragment.append(source.slice(end));
    // Keep newlines intact for selection, clipboard and source offsets.
    // A continuation hangs two spaces beyond the original indentation.
    const lines = document.createDocumentFragment();
    let line = node('span', 'line');
    function flush() {
      const text = line.textContent;
      const indent = text.match(/^ */)[0].length;
      line.style.setProperty('--wrap', Math.min(10, indent + 2) + 'ch');
      if (file.dataset.file === 'saga.ts' && text.trim().startsWith('.')) {
        const handler = text.match(/^\s*\.(?:on|compensate)<['"]([^'"]+)/)?.[1];
        if (handler) line.dataset.event = handler;
      }
      lines.append(line);
      line = node('span', 'line');
    }
    for (const piece of [...fragment.childNodes]) {
      if (piece.nodeType !== Node.TEXT_NODE) {
        line.append(piece);
        continue;
      }
      piece.data.split('\n').forEach((part, i) => {
        if (i) {
          flush();
          lines.append('\n');
        }
        line.append(part);
      });
    }
    flush();
    pre.replaceChildren(lines);
    pre.setAttribute('aria-keyshortcuts', 'ArrowRight ArrowLeft Escape');
    pre.setAttribute(
      'aria-description',
      'Use left and right arrows to inspect types. Escape closes the tooltip.',
    );
    pre.onpointerover = (e) => {
      if (e.pointerType === 'mouse' && info.has(e.target)) show(e.target);
    };
    pre.onpointerout = (e) => {
      if (e.pointerType === 'mouse' && active === e.target) later();
    };
    pre.onclick = (e) => {
      if (info.has(e.target) && getSelection().isCollapsed) show(e.target);
    };
    pre.onblur = dismiss;
    pre.onkeydown = (e) => {
      if (!['ArrowRight', 'ArrowLeft'].includes(e.key) || !symbols.length) return;
      e.preventDefault();
      const forward = e.key === 'ArrowRight';
      const from = symbols.indexOf(active);
      const next = from < 0
        ? (forward ? 0 : symbols.length - 1)
        : (from + (forward ? 1 : -1) + symbols.length) % symbols.length;
      const target = symbols[next];
      target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      show(target);
      pre.setAttribute('aria-describedby', tip.id);
    };
  }
  for (const group of document.querySelectorAll('.sources')) {
    const items = Array.from(group.querySelectorAll('[data-file]'));
    const controls = node('div', 'files');
    const strip = node('div', 'file-tabs');
    strip.setAttribute('role', 'group');
    strip.setAttribute('aria-label', group.getAttribute('aria-label'));
    const copy = node('button', 'copy-file', 'Copy');
    let current, reset;
    const tabs = items.map((file) => {
      const tab = node('button', '', file.dataset.file);
      tab.onclick = () => select(file);
      file.addEventListener('showfile', () => select(file));
      strip.append(tab);
      highlight(file);
      return tab;
    });
    const select = (file) => {
      dismiss();
      current = file;
      copy.textContent = 'Copy';
      items.forEach((item, i) => {
        item.hidden = item !== file;
        tabs[i].setAttribute('aria-pressed', String(item === file));
      });
      if (group.closest('#code')) {
        document.getElementById('call-mode').textContent = {
          'local.ts': 'In process',
          'http.ts': 'HTTP',
          'contract.ts': 'Contract',
        }[file.dataset.file];
      }
      file.dispatchEvent(new Event('selected'));
    };
    copy.onclick = async () => {
      clearTimeout(reset);
      const pre = current.querySelector('pre');
      try {
        await navigator.clipboard.writeText(pre.textContent);
        copy.textContent = 'Copied';
      } catch {
        getSelection().selectAllChildren(pre);
        copy.textContent = 'Selected';
      }
      reset = setTimeout(() => copy.textContent = 'Copy', 1600);
    };
    controls.append(strip, copy);
    group.prepend(controls);
    select(items[0]);
  }
})();

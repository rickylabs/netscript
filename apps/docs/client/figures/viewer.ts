/** The full-screen viewer of a figure. A page loads it when a reader opens one. */
import {
  type Camera,
  keep,
  opening,
  readable,
  type Room,
  show,
  type Size,
  type Spot,
  whole,
  zoomAt,
} from './motion.ts';

/** What the build writes beside each drawing. */
export interface FigureData {
  readonly title: string;
  /** Names, groups and arrows, for a wide stage and for a narrow one. */
  overview?: Sheet[];
  /** The same with details and labels. The one for a narrow stage is missing when it does not fit. */
  full: Sheet[];
  /** The same content as text, in reading order. */
  list: string;
  /** What a reader learns about each part, by its id. */
  cards: Record<string, string>;
  key: string;
}
export interface Sheet extends Size {
  svg: string;
  /** The middle of the first shape. */
  start: Spot;
}

type Mode = 'overview' | 'full' | 'list';
const NAMES: Record<Mode, string> = { overview: 'Overview', full: 'Full', list: 'List' };
const WIDE: Room = { top: 24, side: 48, bottom: 82 };
const NARROW: Room = { top: 28, side: 16, bottom: 84 };
const TAP = 6;

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const files = new Map<string, Promise<FigureData>>();

/** Load the data of a figure once. */
export function load(address: string): Promise<FigureData> {
  let file = files.get(address);
  if (!file) {
    file = fetch(address).then((answer) => {
      if (!answer.ok) throw new Error(`${address}: ${answer.status}`);
      return answer.json();
    });
    file.catch(() => files.delete(address));
    files.set(address, file);
  }
  return file;
}

function html<T extends Element>(source: string): T {
  const box = document.createElement('template');
  box.innerHTML = source.trim();
  return box.content.firstElementChild as T;
}

const icon = (path: string): string =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const CLOSE = icon('M6 6L18 18M18 6L6 18');

function frame(title: string, modes: Mode[], key: string): HTMLDialogElement {
  const dialog = html<HTMLDialogElement>(`<dialog class="ns-viewer">
<header class="ns-viewer__bar"><h2></h2><div role="tablist" aria-label="View">${
    modes.map((m) =>
      `<button type="button" role="tab" data-mode="${m}" id="ns-viewer-${m}" aria-controls="ns-viewer-stage">${
        NAMES[m]
      }</button>`
    ).join('')
  }</div><button type="button" class="ns-viewer__icon" data-close aria-label="Close">${CLOSE}</button></header>
<div class="ns-viewer__area"><div class="ns-viewer__zoom" role="toolbar" aria-label="Zoom"><button type="button" data-zoom="out" aria-label="Zoom out">${
    icon('M5 12H19')
  }</button><button type="button" data-zoom="one" aria-label="Actual size"><output aria-live="off"></output></button><button type="button" data-zoom="in" aria-label="Zoom in">${
    icon('M12 5V19M5 12H19')
  }</button><button type="button" data-zoom="fit">${
    icon(
      'M4.5 9V6.5A2 2 0 0 1 6.5 4.5H9M15 4.5H17.5A2 2 0 0 1 19.5 6.5V9M19.5 15V17.5A2 2 0 0 1 17.5 19.5H15M9 19.5H6.5A2 2 0 0 1 4.5 17.5V15',
    )
  }Fit</button></div>
<div class="ns-viewer__stage" id="ns-viewer-stage" role="tabpanel" tabindex="0"></div>
${key && `<div class="ns-viewer__key">${key}</div>`}
<p class="ns-viewer__hint">Drag to move<span>. Scroll to zoom.</span></p><div class="ns-viewer__pick" role="status" hidden></div></div></dialog>`);
  dialog.setAttribute('aria-label', title);
  // The viewer draws its own focus, so the ring of the theme stops here.
  dialog.dataset.formFocus = 'own';
  dialog.querySelector('h2')!.textContent = title;
  return dialog;
}

/** Open the viewer. It gives the focus back to `opener` when it closes. */
export function openViewer(data: FigureData, opener: HTMLElement): HTMLDialogElement {
  const modes: Mode[] = data.overview ? ['overview', 'full', 'list'] : ['full', 'list'];
  const dialog = frame(data.title, modes, data.key);
  const find = <T extends Element = HTMLElement>(query: string): T =>
    dialog.querySelector<T>(query)!;
  const stage = find('.ns-viewer__stage');
  const readout = find('output');
  const card = find('.ns-viewer__pick');
  const ending = new AbortController();
  const { signal } = ending;

  let mode: Mode = 'full';
  let sheet: Sheet = data.full[0];
  let drawing: SVGSVGElement | null = null;
  let camera: Camera = { k: 1, x: 0, y: 0 };
  let frameId = 0;
  let picked = '';
  /** The rings around the part with the focus and around the selected one. */
  let focused: SVGRectElement | undefined;
  let chosen: SVGRectElement | undefined;

  const size = (): Size => ({ w: stage.clientWidth, h: stage.clientHeight });
  const narrow = (): boolean => stage.clientWidth < 600;
  const legend = dialog.querySelector<HTMLElement>('.ns-viewer__key');
  /** The key lies above the buttons of a phone. */
  const room = (): Room =>
    narrow() ? { ...NARROW, bottom: NARROW.bottom + (legend?.offsetHeight ?? 0) } : WIDE;
  const enough = (): number => readable(narrow());
  const least = (): number => Math.min(whole(sheet, size(), room()).k, enough()) * .6;

  /** The `viewBox` moves, not the picture, so text stays sharp at every size. */
  function draw(): void {
    const { w, h } = size();
    const { k, x, y } = camera;
    drawing?.setAttribute('viewBox', `${-x / k} ${-y / k} ${w / k} ${h / k}`);
    readout.textContent = `${Math.round(k * 100)} %`;
  }
  function stop(): void {
    cancelAnimationFrame(frameId);
    frameId = 0;
  }
  function place(next: Camera): void {
    camera = keep(next, sheet, size());
    if (!frameId) draw();
  }
  function glide(next: Camera): void {
    stop();
    const from = camera;
    const to = keep(next, sheet, size());
    if (calm.matches) return void (camera = to, draw());
    const began = performance.now();
    const step = (now: number): void => {
      const t = Math.min(1, (now - began) / 240);
      const e = 1 - (1 - t) ** 3;
      // The size changes by the same factor in each step. The place follows it.
      const k = from.k * (to.k / from.k) ** e;
      const s = to.k === from.k ? e : (k - from.k) / (to.k - from.k);
      camera = { k, x: from.x + (to.x - from.x) * s, y: from.y + (to.y - from.y) * s };
      draw();
      frameId = t < 1 ? requestAnimationFrame(step) : 0;
    };
    frameId = requestAnimationFrame(step);
  }
  const middle = (): Spot => ({ x: stage.clientWidth / 2, y: stage.clientHeight / 2 });
  const zoom = (factor: number, at = middle()): void => glide(zoomAt(camera, factor, at, least()));
  const fit = (): void => glide(whole(sheet, size(), room()));

  /** Drop the selection. The focus goes back to the part. */
  function leave(): void {
    const part = drawing?.querySelector<SVGGElement>(`[data-part="${CSS.escape(picked)}"].dg-node`);
    pick('');
    (part ?? stage).focus({ preventScroll: true });
  }
  function pick(id: string): void {
    picked = id;
    const info = data.cards[id];
    drawing?.classList.toggle('is-traced', Boolean(info));
    card.hidden = !info;
    dialog.classList.toggle('has-pick', Boolean(info));
    if (!drawing) return;
    const near = new Set([id]);
    const links = [...drawing.querySelectorAll<SVGGElement>('[data-from]')];
    for (const link of links) {
      const { from = '', to = '' } = link.dataset;
      const on = from === id || to === id;
      link.classList.toggle('is-on', on);
      if (!on) continue;
      near.add(from).add(to);
      // A lit arrow lies above the others.
      link.parentNode!.insertBefore(link, links.at(-1)!.nextSibling);
    }
    for (const part of drawing.querySelectorAll<SVGGElement>('[data-part]:not([data-from])')) {
      const { part: own = '', group = '' } = part.dataset;
      part.classList.toggle('is-on', near.has(own) || near.has(group));
    }
    chosen?.remove();
    if (!info) return;
    card.innerHTML =
      `<button type="button" class="ns-viewer__icon" data-drop aria-label="Close the details">${CLOSE}</button>${info}`;
    const shape = drawing.querySelector<SVGGraphicsElement>(
      `[data-part="${CSS.escape(id)}"]:not([data-from])`,
    );
    if (!shape) return;
    const space = narrow() ? { ...room(), bottom: card.offsetHeight + 16 } : room();
    const around = areaOf([shape]);
    focused?.remove();
    chosen = ringOn(shape);
    const all = areaOf([...drawing.querySelectorAll<SVGGraphicsElement>('.dg-node.is-on')]);
    // Both ends of its arrows, when that stays readable. Otherwise the part itself.
    const both = Math.min(
      1,
      (stage.clientWidth - space.side * 2) / all.w,
      (stage.clientHeight - space.top - space.bottom) / all.h,
    );
    const clear = both >= enough();
    const k = clear
      ? Math.min(both, Math.max(camera.k, enough()))
      : narrow()
      ? Math.max(camera.k, enough())
      : camera.k;
    const part = clear ? all : around;

    const close = zoomAt(camera, k / camera.k, {
      x: camera.x + (part.x + part.w / 2) * camera.k,
      y: camera.y + (part.y + part.h / 2) * camera.k,
    }, least());
    glide(show(close, part, size(), space));
  }

  /** Draw a ring that follows the outline of a part. */
  function ringOn(part: SVGGraphicsElement): SVGRectElement {
    const { x, y, width, height } = part.getBBox();
    const ring = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    const round = Number(part.querySelector('rect')?.getAttribute('rx') ?? 0);
    const look = {
      class: 'dg-focus',
      x: x - 5,
      y: y - 5,
      width: width + 10,
      height: height + 10,
      rx: round ? round + 5 : 3,
    };
    for (const [name, value] of Object.entries(look)) ring.setAttribute(name, `${value}`);
    part.append(ring);
    return ring;
  }

  /** The area of some parts, in the units of the drawing. */
  function areaOf(parts: readonly SVGGraphicsElement[]): Spot & Size {
    const boxes = parts.map((part) => {
      const { x, y, width, height } = part.getBBox();
      const by = part.transform.baseVal.consolidate()?.matrix;
      return [x + (by?.e ?? 0), y + (by?.f ?? 0), width, height];
    });
    const x = Math.min(...boxes.map((b) => b[0]));
    const y = Math.min(...boxes.map((b) => b[1]));
    return {
      x,
      y,
      w: Math.max(...boxes.map((b) => b[0] + b[2])) - x,
      h: Math.max(...boxes.map((b) => b[1] + b[3])) - y,
    };
  }

  function select(next: Mode, focus = false): void {
    mode = next;
    stop();
    pick('');
    for (const tab of dialog.querySelectorAll<HTMLButtonElement>('[role=tab]')) {
      const on = tab.dataset.mode === mode;
      tab.setAttribute('aria-selected', `${on}`);
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    }
    stage.setAttribute('aria-labelledby', `ns-viewer-${mode}`);
    dialog.dataset.mode = mode;
    drawing = null;
    if (mode === 'list') {
      stage.innerHTML = data.list;
      stage.scrollTop = 0;
      return;
    }
    sheet = sheetOf(mode)!;
    stage.innerHTML = sheet.svg;
    drawing = stage.querySelector('svg')!;
    // A keyboard reaches every part that has something to say.
    for (const part of drawing.querySelectorAll<SVGGElement>('.dg-node')) {
      if (!data.cards[part.dataset.part!]) continue;
      part.setAttribute('role', 'button');
      part.setAttribute('tabindex', '0');
      part.setAttribute(
        'aria-label',
        [...part.querySelectorAll('text.dg-title')].map((t) => t.textContent).join(' '),
      );
    }
    camera = opening(sheet, size(), room(), sheet.start, enough());
    draw();
    // A phone cuts a large drawing at its sides. The hint stays until the reader moves it.
    dialog.classList.toggle('is-cut', sheet.w * camera.k > stage.clientWidth);
  }

  // Tabs
  find('[role=tablist]').addEventListener('click', (event) => {
    const tab = (event.target as Element).closest<HTMLElement>('[role=tab]');
    if (tab) select(tab.dataset.mode as Mode);
  });
  find('[role=tablist]').addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    select(modes.at((modes.indexOf(mode) + step) % modes.length)!, true);
  });
  // Buttons
  dialog.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLElement>('button');
    if (!button) return;
    if ('close' in button.dataset) dialog.close();
    if ('drop' in button.dataset) {
      leave();
    }
    const way = button.dataset.zoom;
    if (way === 'in') zoom(1.35);
    if (way === 'out') zoom(1 / 1.35);
    if (way === 'one') zoom(1 / camera.k);
    if (way === 'fit') fit();
  });
  // Keys
  stage.addEventListener('keydown', (event) => {
    if (!drawing || event.ctrlKey || event.metaKey || event.altKey) return;
    const far = event.shiftKey ? 240 : 80;
    const move =
      { ArrowLeft: [far, 0], ArrowRight: [-far, 0], ArrowUp: [0, far], ArrowDown: [0, -far] }[
        event.key
      ];
    if (move) glide({ ...camera, x: camera.x + move[0], y: camera.y + move[1] });
    else if (event.key === '+' || event.key === '=') zoom(1.35);
    else if (event.key === '-') zoom(1 / 1.35);
    else if (event.key === '0') fit();
    else if (event.key === '1') zoom(1 / camera.k);
    else if (event.key === 'Enter' || event.key === ' ') {
      const id = (event.target as Element).closest<SVGGElement>('.dg-node')?.dataset.part ?? '';
      pick(id === picked ? '' : id);
    } else return;
    event.preventDefault();
  });

  // Fingers and pointers
  const down = new Map<number, Spot>();
  let trail: (Spot & { t: number })[] = [];
  let moved = 0;
  let hit = '';
  let lastTap = { t: 0, x: 0, y: 0 };
  const local = (event: MouseEvent): Spot => {
    const box = stage.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const spread = (): { at: Spot; gap: number } => {
    const [a, b] = [...down.values()];
    return {
      at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      gap: Math.hypot(a.x - b.x, a.y - b.y),
    };
  };
  stage.addEventListener('pointerdown', (event) => {
    if (!drawing || event.button) return;
    stop();
    stage.setPointerCapture(event.pointerId);
    if (!down.size) {
      moved = 0;
      hit = (event.target as Element).closest<SVGGElement>('.dg-node')?.dataset.part ?? '';
    }
    down.set(event.pointerId, local(event));
    trail = [];
  });
  stage.addEventListener('pointermove', (event) => {
    const before = down.get(event.pointerId);
    if (!before) return;
    const at = local(event);
    if (down.size === 1) {
      moved += Math.hypot(at.x - before.x, at.y - before.y);
      if (moved > TAP) {
        stage.classList.add('is-moving');
        dialog.classList.remove('is-cut');
        place({ ...camera, x: camera.x + at.x - before.x, y: camera.y + at.y - before.y });
      }
      down.set(event.pointerId, at);
      trail = [...trail.filter((p) => event.timeStamp - p.t < 90), { ...at, t: event.timeStamp }];
      return;
    }
    if (down.size !== 2) return;
    moved = Infinity;
    const old = spread();
    down.set(event.pointerId, at);
    const now = spread();
    const next = zoomAt(camera, now.gap / (old.gap || 1), old.at, least());
    place({ ...next, x: next.x + now.at.x - old.at.x, y: next.y + now.at.y - old.at.y });
  });
  function release(event: PointerEvent): void {
    if (!down.delete(event.pointerId) || down.size) return void (trail = []);
    stage.classList.remove('is-moving');
    if (event.type === 'pointercancel') return;
    if (moved <= TAP) return tap(event);
    const first = trail.find((p) => event.timeStamp - p.t < 90);
    const last = trail.at(-1);
    if (!first || !last || last.t - first.t < 8 || calm.matches) return;
    coast((last.x - first.x) / (last.t - first.t), (last.y - first.y) / (last.t - first.t));
  }
  function tap(event: PointerEvent): void {
    const at = local(event);
    const twice = event.timeStamp - lastTap.t < 320 &&
      Math.hypot(at.x - lastTap.x, at.y - lastTap.y) < 24;
    lastTap = { t: twice ? 0 : event.timeStamp, ...at };
    if (twice) {
      pick('');
      if (camera.k > 1.5) fit();
      else zoom(camera.k < .8 ? 1 / camera.k : 1.8, at);
    } else pick(hit === picked ? '' : hit);
  }
  /** The drawing goes on after a quick move and slows down. */
  function coast(vx: number, vy: number): void {
    stop();
    let time = performance.now();
    const step = (now: number): void => {
      const gone = Math.min(40, now - time);
      time = now;
      const slower = .996 ** gone;
      vx *= slower;
      vy *= slower;
      camera = keep({ ...camera, x: camera.x + vx * gone, y: camera.y + vy * gone }, sheet, size());
      draw();
      frameId = Math.hypot(vx, vy) > .02 ? requestAnimationFrame(step) : 0;
    };
    frameId = requestAnimationFrame(step);
  }
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener('wheel', (event) => {
    if (!drawing) return;
    event.preventDefault();
    stop();
    const unit = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? stage.clientHeight : 1;
    const [dx, dy] = [event.deltaX * unit, event.deltaY * unit];
    // A pinch on a touchpad arrives as Ctrl and wheel. Two fingers send small steps and move it.
    const wheel = !dx && (event.deltaMode === 1 || Math.abs(dy) >= 80);
    if (event.ctrlKey || event.metaKey || (wheel && !event.shiftKey)) {
      const step = Math.max(-60, Math.min(60, dy)) * (event.ctrlKey && !wheel ? .01 : .004);
      place(zoomAt(camera, Math.exp(-step), local(event), least()));
    } else if (event.shiftKey && !dx) place({ ...camera, x: camera.x - dy });
    else place({ ...camera, x: camera.x - dx, y: camera.y - dy });
  }, { passive: false });
  // Without this a browser sees a fling of its own and swallows the next tap on a button.
  stage.addEventListener('touchmove', (event) => {
    if (drawing) event.preventDefault();
  }, { passive: false });
  // Safari zooms the page with its own events.
  stage.addEventListener('gesturestart', (event) => event.preventDefault());

  // Escape leaves the selected part first and then the viewer.
  dialog.addEventListener('cancel', (event) => {
    if (!picked) return;
    event.preventDefault();
    leave();
  });
  stage.addEventListener('focusin', (event) => {
    focused?.remove();
    const part = (event.target as Element).closest<SVGGElement>('.dg-node');
    if (!part?.matches(':focus-visible')) return;
    if (part.dataset.part !== picked) focused = ringOn(part);
    if (!picked) glide(show(camera, areaOf([part]), size(), room()));
  });
  stage.addEventListener('focusout', () => focused?.remove());
  let known = size();
  const watch = new ResizeObserver(() => {
    const now = size();
    if (!drawing || (now.w === known.w && now.h === known.h)) return void (known = now);
    stop();
    // The same place stays in the middle when the window or the phone turns.
    camera = keep(
      { ...camera, x: camera.x + (now.w - known.w) / 2, y: camera.y + (now.h - known.h) / 2 },
      sheet,
      now,
    );
    known = now;
    draw();
  });
  // The back gesture of a phone closes the viewer and not the page.
  addEventListener('popstate', () => dialog.close(), { signal });
  dialog.addEventListener('close', () => {
    ending.abort();
    watch.disconnect();
    stop();
    document.documentElement.classList.remove('has-viewer');
    dialog.remove();
    if (history.state?.viewer) history.back();
    opener.focus({ preventScroll: true });
  });

  document.body.append(dialog);
  document.documentElement.classList.add('has-viewer');
  dialog.showModal();
  history.pushState({ ...history.state, viewer: true }, '');
  select(first());
  known = size();
  watch.observe(stage);
  stage.focus({ preventScroll: true });
  return dialog;

  function sheetOf(mode: 'full' | 'overview'): Sheet | undefined {
    const sheets = mode === 'full' ? data.full : data.overview;
    return narrow() ? sheets?.at(-1) : sheets?.[0];
  }

  /** The mode with the most that a reader can read at once. */
  function first(): Mode {
    const fits = (s?: Sheet): boolean => !!s && whole(s, size(), room()).k >= enough();
    // A phone shows a long drawing from its top, as long as nothing is cut at the sides.
    if (fits(sheetOf('full')) || (narrow() && data.full.length > 1)) return 'full';
    if (fits(sheetOf('overview'))) return 'overview';
    return narrow() ? 'list' : data.overview ? 'overview' : 'full';
  }
}

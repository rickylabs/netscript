/**
 * Just enough of a DOM to run the real engine and the real drawings in a test: a tree of elements
 * with attributes, and one fake element for every selector the engine asks for. There is no layout.
 */
export class Node_ {
  childNodes: Node_[] = [];
  parentElement: Node_ | null = null;
  attrs: Map<string, string> = new Map();
  dataset: Record<string, string> = {};
  names: Set<string> = new Set();
  innerHTML = '';
  clientWidth = 744;
  private own = '';
  id = '';
  tagName = '';
  onclick?: () => void;
  constructor(public nodeName: string) {}
  querySelector(_: string): Node_ | null {
    return null;
  }
  get textContent(): string {
    return this.own + this.childNodes.map((c) => c.textContent).join('');
  }
  set textContent(s: string) {
    this.childNodes = [];
    this.own = s;
  }
  classList: { add(c: string): void; toggle(c: string, on: boolean): void } = {
    add: (c) => void this.names.add(c),
    toggle: (c, on) => void (on ? this.names.add(c) : this.names.delete(c)),
  };
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  insertAdjacentHTML(_: string, s: string): void {
    this.innerHTML += s;
  }
  private at(i: number, n: Node_): void {
    n.remove();
    this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, n);
    n.parentElement = this;
  }
  append(...all: Node_[]): void {
    all.forEach((n) => this.at(-1, n));
  }
  prepend(n: Node_): void {
    this.at(0, n);
  }
  after(n: Node_): void {
    const up = this.parentElement!;
    n.remove();
    up.at(up.childNodes.indexOf(this) + 1, n);
  }
  replaceWith(n: Node_): void {
    this.after(n);
    this.remove();
  }
  remove(): void {
    const up = this.parentElement;
    if (up) up.childNodes.splice(up.childNodes.indexOf(this), 1);
    this.parentElement = null;
  }
  get firstElementChild(): Node_ | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): Node_ | null {
    return this.childNodes.at(-1) ?? null;
  }
  get nextElementSibling(): Node_ | null {
    const all = this.parentElement?.childNodes ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  /** Every element below this one, in painting order. */
  all(): Node_[] {
    return this.childNodes.flatMap((c) => [c, ...c.all()]);
  }
}

/** A figure with the parts that `mount` looks for. `controls` are the names of its buttons. */
export class Figure extends Node_ {
  parts: Map<string, Node_> = new Map();
  buttons: Node_[];
  constructor(id: string, controls: string[]) {
    super('section');
    this.id = id;
    this.buttons = controls.map((k) => {
      const b = new Node_('button');
      b.tagName = 'BUTTON';
      b.dataset.a = k;
      return b;
    });
    const box = new Node_('div');
    box.append(this.querySelector('.live'));
    this.querySelector('.words').innerHTML = 'Hint';
  }
  override querySelector(q: string): Node_ {
    if (q.startsWith('[data-y')) return Object.assign(new Node_('svg'), { outerHTML: '' });
    if (!this.parts.has(q)) this.parts.set(q, new Node_(q));
    return this.parts.get(q)!;
  }
  querySelectorAll(q: string): Node_[] {
    return q === '[data-a]' ? this.buttons : [];
  }
}

const standsIn = (figure: object): figure is HTMLElement =>
  'querySelector' in figure && 'dataset' in figure;

/** The figure as the element that `mount` expects. The engine only calls what `Figure` has. */
export function element(figure: Figure): HTMLElement {
  if (!standsIn(figure)) throw new TypeError('The figure has no querySelector.');
  return figure;
}

/** Put the globals in place that the engine uses. Frames only run when a test asks for them. */
export function install(): void {
  Object.assign(globalThis, {
    document: { createElementNS: (_: string, t: string) => new Node_(t) },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    ResizeObserver: class {
      observe(): void {}
    },
  });
}

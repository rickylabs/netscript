/**
 * Zero-dependency minimal DOM harness for real Preact `render()` and `hydrate()` tests in Deno.
 *
 * Supports element creation, text nodes, attributes, style props, event listeners, synthetic
 * `isTrusted` dispatch, and mock `<iframe>` `contentWindow` messaging.
 */

import type { ContainerNode } from 'preact';

export interface MinimalEvent {
  readonly type: string;
  readonly isTrusted: boolean;
  target: MinimalNode | null;
  currentTarget: MinimalNode | null;
  defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

export class MinimalNode implements ContainerNode {
  readonly nodeType: number;
  parentNode: MinimalNode | null = null;
  readonly childNodes: MinimalNode[] = [];
  #data = '';

  constructor(nodeType: number, data = '') {
    this.nodeType = nodeType;
    this.#data = data;
  }

  contains(other: ContainerNode | null): boolean {
    if (!other) return false;
    let cur: ContainerNode | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  appendChild(child: ContainerNode): ContainerNode {
    const node = child as MinimalNode;
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }

  insertBefore(child: ContainerNode, before: ContainerNode | null): ContainerNode {
    const node = child as MinimalNode;
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    if (!before) {
      this.childNodes.push(node);
      return node;
    }
    const idx = this.childNodes.indexOf(before as MinimalNode);
    if (idx === -1) this.childNodes.push(node);
    else this.childNodes.splice(idx, 0, node);
    return node;
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  removeChild(child: ContainerNode): ContainerNode {
    const node = child as MinimalNode;
    const idx = this.childNodes.indexOf(node);
    if (idx !== -1) this.childNodes.splice(idx, 1);
    node.parentNode = null;
    return node;
  }

  get data(): string {
    return this.#data;
  }

  set data(value: string) {
    this.#data = String(value);
  }

  get nodeValue(): string {
    return this.#data;
  }

  set nodeValue(value: string) {
    this.#data = String(value);
  }

  get firstChild(): MinimalNode | null {
    return this.childNodes[0] ?? null;
  }

  get nextSibling(): MinimalNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }

  get textContent(): string {
    if (this.nodeType === 3) return this.#data;
    return this.childNodes.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    if (this.nodeType === 3) {
      this.#data = String(value);
      return;
    }
    this.childNodes.length = 0;
    if (value !== '') {
      const text = new MinimalNode(3, String(value));
      text.parentNode = this;
      this.childNodes.push(text);
    }
  }
}

export class MinimalElement extends MinimalNode {
  readonly localName: string;
  readonly tagName: string;
  readonly attributes: Map<string, string> = new Map<string, string>();
  readonly style: Record<string, string> = {};
  readonly #listeners = new Map<string, Set<(event: MinimalEvent) => void>>();
  value = '';
  checked = false;
  disabled = false;
  open = false;
  onclick: ((event: MinimalEvent) => void) | null = null;
  oninput: ((event: MinimalEvent) => void) | null = null;
  onchange: ((event: MinimalEvent) => void) | null = null;
  onclose: ((event: MinimalEvent) => void) | null = null;
  contentWindow: { postMessage: (msg: unknown, targetOrigin: string) => void } | null = null;

  constructor(tagName: string) {
    super(1);
    this.localName = tagName.toLowerCase();
    this.tagName = tagName.toUpperCase();
  }

  get className(): string {
    return this.attributes.get('class') ?? '';
  }

  set className(value: string) {
    this.attributes.set('class', value);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  addEventListener(type: string, listener: (event: MinimalEvent) => void): void {
    let set = this.#listeners.get(type);
    if (!set) {
      set = new Set();
      this.#listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: MinimalEvent) => void): void {
    this.#listeners.get(type)?.delete(listener);
  }

  dispatchEvent(event: MinimalEvent): boolean {
    const dispatched: MinimalEvent = {
      ...event,
      target: this,
      currentTarget: this,
    };
    const set = this.#listeners.get(event.type);
    if (set) {
      for (const listener of [...set]) {
        listener.call(this, dispatched);
      }
    }
    return !dispatched.defaultPrevented;
  }

  click(options: { readonly isTrusted?: boolean } = {}): void {
    const evt: MinimalEvent = {
      type: 'click',
      isTrusted: options.isTrusted ?? true,
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
    };
    this.dispatchEvent(evt);
  }

  querySelectorAll(predicate: (el: MinimalElement) => boolean): MinimalElement[] {
    const results: MinimalElement[] = [];
    const walk = (node: MinimalNode): void => {
      if (node instanceof MinimalElement) {
        if (predicate(node)) results.push(node);
      }
      for (const child of node.childNodes) walk(child);
    };
    for (const child of this.childNodes) walk(child);
    return results;
  }

  querySelector(predicate: (el: MinimalElement) => boolean): MinimalElement | null {
    return this.querySelectorAll(predicate)[0] ?? null;
  }
}

export interface MinimalDomEnvironment {
  readonly document: {
    readonly createElement: (tag: string) => MinimalElement;
    readonly createElementNS: (_ns: string, tag: string) => MinimalElement;
    readonly createTextNode: (data: string) => MinimalNode;
    readonly body: MinimalElement;
  };
  readonly container: MinimalElement;
  readonly restore: () => void;
}

/** Install a scoped minimal `document` onto `globalThis` for Preact DOM tests and return a cleanup hook. */
export function installMinimalDom(): MinimalDomEnvironment {
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  const prevCancelRaf = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame');
  const body = new MinimalElement('body');
  const container = new MinimalElement('div');
  body.appendChild(container);

  const doc = {
    createElement: (tag: string): MinimalElement => new MinimalElement(tag),
    createElementNS: (_ns: string, tag: string): MinimalElement => new MinimalElement(tag),
    createTextNode: (data: string): MinimalNode => new MinimalNode(3, data),
    body,
  };

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: doc,
  });
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: (cb: FrameRequestCallback): number => Number(setTimeout(() => cb(Date.now()), 0)),
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: (id: number): void => clearTimeout(id),
  });

  return {
    document: doc,
    container,
    restore: (): void => {
      if (prevDocument) {
        Object.defineProperty(globalThis, 'document', prevDocument);
      } else {
        delete (globalThis as Record<string, unknown>).document;
      }
      if (prevRaf) {
        Object.defineProperty(globalThis, 'requestAnimationFrame', prevRaf);
      } else {
        delete (globalThis as Record<string, unknown>).requestAnimationFrame;
      }
      if (prevCancelRaf) {
        Object.defineProperty(globalThis, 'cancelAnimationFrame', prevCancelRaf);
      } else {
        delete (globalThis as Record<string, unknown>).cancelAnimationFrame;
      }
    },
  };
}

/** Flush queued microtasks and Preact effect ticks (covers Preact's 100ms RAF fallback). */
export async function flushPreactTicks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 120));
}

// Adapted from @frsh/fresh dist/server/render.js. See THIRD_PARTY_NOTICES.md.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Fragment, h, options, type VNode } from 'preact';
import { Suspense } from 'preact/compat';
import type { PageContent } from '../domain/types.ts';
import { comment, Head, Partial } from '../runtime/components.ts';
import { HeadEntries } from './head-entries.ts';
import { type BootData, isExport, isSignal } from './serialization.ts';
import { StreamBoundaries } from './stream-boundaries.ts';

type Scope = BootData | 'island' | 'head' | 'shell';

function emptyData(): BootData {
  return { islands: [], events: [], signals: [] };
}

export class ServerRenderContext {
  readonly regions: Set<string> = new Set<string>();
  readonly page: BootData = emptyData();
  readonly fragments: BootData = emptyData();
  // The renderer sets the parent before __b, including on a Suspense retry.
  // A thrown promise can skip diffed, so nesting cannot rely on balanced hooks.
  readonly scopes: WeakMap<VNode, Scope> = new WeakMap();
  restore?: () => void;
  clientNav = false;
  readonly head: HeadEntries = new HeadEntries();

  extract(html: string): { html: string; head: string } {
    if (this.boundaries) html = this.boundaries.extract(html);
    // Commit names from emitted markup only. A suspended subtree may be
    // discarded entirely, then rendered again with fresh VNodes.
    for (
      const [, name] of html.matchAll(/<!--fresh-partial:(?:replace|append|prepend):([^<>]+?)-->/g)
    ) {
      if (this.regions.has(name)) throw new TypeError(`Duplicate partial: ${name}`);
      this.regions.add(name);
    }
    return this.head.extract(html, this.partial && this.regions.size > 0);
  }

  readonly boundaries?: StreamBoundaries;

  constructor(readonly partial: boolean, streaming = false, readonly pageDocument = false) {
    if (streaming) this.boundaries = new StreamBoundaries();
  }
}

const storage = new AsyncLocalStorage<ServerRenderContext>();

function signalChild(data: BootData, child: PageContent): PageContent {
  if (Array.isArray(child)) return child.map((item) => signalChild(data, item));
  if (!isSignal(child)) return child;
  const index = data.signals.push(child) - 1;
  return h(
    Fragment,
    null,
    comment(`fresh-signal:${index}`),
    child.peek() as PageContent,
    comment('/fresh-signal'),
  );
}

function bindProps(context: ServerRenderContext, vnode: VNode, data: BootData): void {
  const props: Record<string, unknown> = { ...vnode.props };
  const signals: Record<string, number> = {};
  const events: BootData['events'][number] = [];
  for (const [key, value] of Object.entries(props)) {
    if (key === 'children') {
      props.children = signalChild(data, vnode.props.children);
    } else if (key === 'f-client-nav') {
      if (value != null && String(value) !== 'false') context.clientNav = true;
      if (typeof value === 'boolean') props[key] = String(value);
    } else if (isSignal(value)) {
      props[key] = value.peek();
      signals[key] = data.signals.push(value) - 1;
    } else if (/^on[A-Z]/.test(key) && typeof value === 'function') {
      if (!isExport(value) && !('__FRESH_FROM_FACTORY' in value)) {
        throw new TypeError(`Unmarked ${key} handler outside an island`);
      }
      events.push({ event: key, handler: value });
      delete props[key];
    }
  }
  if (events.length) props['f-eh'] = String(data.events.push(events) - 1);
  if (Object.keys(signals).length) props['f-s'] = JSON.stringify(signals);
  const original = vnode.props;
  context.restore = () => {
    vnode.props = original;
    context.restore = undefined;
  };
  vnode.props = { children: original.children, ...props };
}

function before(context: ServerRenderContext, vnode: VNode): void {
  // Preact has already read the previous node's props by the time it visits
  // its first child. Restore also on leaf completion and before a retry.
  context.restore?.();
  const parent = (vnode as VNode & { __?: VNode }).__;
  const scope = (parent && context.scopes.get(parent)) ?? context.page;
  const Component = vnode.type;
  context.scopes.set(vnode, scope);
  if (Object.is(Component, Suspense) && context.boundaries) {
    context.boundaries.wrap(vnode, context.page);
  } else if (Component === Head) {
    context.scopes.set(vnode, 'head');
    vnode.type = (props) => {
      vnode.type = Component;
      return props.children;
    };
  } else if (scope === 'head' || scope === 'shell') {
    if (typeof Component === 'string') {
      context.scopes.set(vnode, context.page);
      // A direct ctx.render(document) handler owns the page title. A file
      // route's shared shell title remains a default on partial requests.
      const pageTitle = context.pageDocument && Component === 'title';
      context.head.mark(vnode, Component, scope === 'shell' && !pageTitle);
    }
  } else if (Component === Partial) {
    if (scope === 'island') throw new TypeError('A partial cannot be nested inside an island');
    if (context.partial) context.scopes.set(vnode, context.fragments);
  } else if (scope === 'island') {
    return;
  } else if (typeof Component === 'string') {
    if (Component === 'head') context.scopes.set(vnode, 'shell');
    bindProps(context, vnode, scope);
  } else if (isExport(Component)) {
    context.scopes.set(vnode, 'island');
    const key = vnode.key == null
      ? ''
      : ':' + encodeURIComponent(String(vnode.key)).replaceAll('-', '%2D');
    vnode.type = (props) => {
      vnode.type = Component;
      const index = scope.islands.push({ Component, props }) - 1;
      return h(
        Fragment,
        null,
        comment(`fresh-island:${index}${key}`),
        h(Component, props),
        comment('/fresh-island'),
      );
    };
  }
}

let installed = false;

function install(): void {
  if (installed) return;
  installed = true;
  // __b is Preact's before-diff hook. It also sees JSX built before the render started.
  const hooks: typeof options & { __b?: (vnode: VNode) => void } = options;
  const { __b: previous, diffed } = hooks;
  hooks.__b = (vnode) => {
    const context = storage.getStore();
    if (context) before(context, vnode);
    previous?.(vnode);
  };
  hooks.diffed = (vnode) => {
    storage.getStore()?.restore?.();
    diffed?.(vnode);
  };
}

export function withRenderContext<T>(context: ServerRenderContext, render: () => T): T {
  install();
  return storage.run(context, render);
}

// Adapted from @frsh/fresh dist/server/render.js. See THIRD_PARTY_NOTICES.md.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Fragment, h, options, type VNode } from 'preact';
import type { PageContent } from '../domain/types.ts';
import { comment, Head, Partial } from '../runtime/components.ts';
import { HeadEntries } from './head-entries.ts';
import { type BootData, isExport, isSignal } from './serialization.ts';
import { StreamBoundaries } from './stream-boundaries.ts';

type Scope = BootData | 'island' | 'head' | 'shell';

const PARTIAL_MARKER = '<!--fresh-partial:';

// Match Preact 11 / preact-render-to-string's pre-mangled Suspense prototype hook (`_childDidSuspend` -> `__c`)
// without eagerly importing `preact/compat`, which installs a global `options.vnode` compat hook on every VNode.
function isSuspenseComponent(component: unknown): boolean {
  return typeof component === 'function' &&
    typeof (component as { prototype?: { __c?: unknown } }).prototype?.__c === 'function';
}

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
    let pos = html.indexOf(PARTIAL_MARKER);
    while (pos !== -1) {
      const modeStart = pos + PARTIAL_MARKER.length;
      let nameStart = -1;
      if (html.startsWith('replace:', modeStart)) nameStart = modeStart + 8;
      else if (html.startsWith('append:', modeStart)) nameStart = modeStart + 7;
      else if (html.startsWith('prepend:', modeStart)) nameStart = modeStart + 8;
      if (nameStart !== -1) {
        const end = html.indexOf('-->', nameStart);
        if (end !== -1) {
          const name = html.slice(nameStart, end);
          if (name.length > 0 && !name.includes('<') && !name.includes('>')) {
            if (this.regions.has(name)) throw new TypeError(`Duplicate partial: ${name}`);
            this.regions.add(name);
            pos = html.indexOf(PARTIAL_MARKER, end + 3);
            continue;
          }
        }
      }
      pos = html.indexOf(PARTIAL_MARKER, modeStart);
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
  if (Array.isArray(child)) {
    let copied: PageContent[] | undefined;
    for (let i = 0; i < child.length; i++) {
      const item = child[i];
      const next = signalChild(data, item);
      if (copied) copied[i] = next;
      else if (next !== item) {
        copied = child.slice();
        copied[i] = next;
      }
    }
    return copied ?? child;
  }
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

function isEventPropName(key: string): boolean {
  if (key.length <= 2) return false;
  if (key.charCodeAt(0) !== 111 || key.charCodeAt(1) !== 110) return false;
  const third = key.charCodeAt(2);
  return third >= 65 && third <= 90;
}

function bindProps(context: ServerRenderContext, vnode: VNode, data: BootData): void {
  const original = vnode.props as Record<string, unknown> & {
    children: VNode['props']['children'];
  };
  if (!original) return;
  let props: (Record<string, unknown> & { children: VNode['props']['children'] }) | undefined;
  let signals: Record<string, number> | undefined;
  let events: BootData['events'][number] | undefined;
  for (const key in original) {
    if (!Object.hasOwn(original, key)) continue;
    const value = original[key];
    if (key === 'children') {
      const next = signalChild(data, value as PageContent);
      if (next !== value) {
        props ??= { ...original };
        props.children = next;
      }
    } else if (key === 'f-client-nav') {
      if (value != null && String(value) !== 'false') context.clientNav = true;
      if (typeof value === 'boolean') {
        props ??= { ...original };
        props[key] = String(value);
      }
    } else if (isSignal(value)) {
      props ??= { ...original };
      signals ??= {};
      props[key] = value.peek();
      signals[key] = data.signals.push(value) - 1;
    } else if (typeof value === 'function' && isEventPropName(key)) {
      if (!isExport(value) && !('__FRESH_FROM_FACTORY' in value)) {
        throw new TypeError(`Unmarked ${key} handler outside an island`);
      }
      props ??= { ...original };
      events ??= [];
      events.push({ event: key, handler: value });
      delete props[key];
    }
  }
  if (!props) return;
  if (events) props['f-eh'] = String(data.events.push(events) - 1);
  if (signals) props['f-s'] = JSON.stringify(signals);
  context.restore = () => {
    vnode.props = original;
    context.restore = undefined;
  };
  vnode.props = props;
}

function before(context: ServerRenderContext, vnode: VNode): void {
  // Preact has already read the previous node's props by the time it visits
  // its first child. Restore also on leaf completion and before a retry.
  context.restore?.();
  const parent = (vnode as VNode & { __?: VNode }).__;
  const scope = (parent && context.scopes.get(parent)) ?? context.page;
  const Component = vnode.type;
  context.scopes.set(vnode, scope);
  if (context.boundaries && isSuspenseComponent(Component)) {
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

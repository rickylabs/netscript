// Adapted from @frsh/fresh dist/server/render.js. See THIRD_PARTY_NOTICES.md.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Fragment, h, isValidElement, options, toChildArray, type VNode } from 'preact';
import type { PageContent } from '../domain/types.ts';
import { comment, Head, Partial } from '../runtime/components.ts';
import { type BootData, isExport, isSignal } from './serialization.ts';

function emptyData(): BootData {
  return { islands: [], events: [], signals: [] };
}

export class ServerRenderContext {
  readonly regions: Set<string> = new Set<string>();
  readonly page: BootData = emptyData();
  readonly fragments: BootData = emptyData();
  readonly originals: WeakMap<VNode, () => void> = new WeakMap<VNode, () => void>();
  clientNav = false;
  #headKeys: string[] = [];

  // Render each contribution in its original provider tree. Extract the already
  // escaped HTML from the shell or Suspense chunk instead of rendering it again.
  markHead(children: PageContent): PageContent {
    return toChildArray(children).map((node): PageContent => {
      if (!isValidElement(node)) return null;
      if (node.type === Fragment) return this.markHead(node.props.children);
      const { id, name, property, rel } = node.props as Record<string, unknown>;
      const index = this.#headKeys.length;
      let key = 'item:' + index;
      if (node.type === 'title' || node.type === 'base') key = node.type;
      else if (id) key = 'id:' + id;
      else if (node.type === 'meta' && (name || property)) key = 'meta:' + (name || property);
      else if (node.type === 'link' && (rel === 'canonical' || rel === 'manifest')) key = rel;
      else if (node.key != null) key = 'key:' + node.key;
      this.#headKeys.push(key);
      return h(Fragment, null, comment('fresh-meta:' + index), node, comment('/fresh-meta'));
    });
  }

  extract(html: string): { html: string; head: string } {
    const entries = new Map<string, string>();
    html = html.replace(
      /<!--fresh-meta:(\d+)-->([\s\S]*?)<!--\/fresh-meta-->/g,
      (_, id, content) => {
        entries.set(this.#headKeys[Number(id)], content);
        return '';
      },
    );
    return { html, head: [...entries.values()].join('') };
  }

  partialDepth = 0;
  inIsland = false;

  constructor(readonly partial: boolean) {}

  // If no region renders, return the original document and its bindings in one pass.
  get data(): BootData {
    return this.partial && this.partialDepth > 0 ? this.fragments : this.page;
  }
}

const storage = new AsyncLocalStorage<ServerRenderContext>();

function signalChild(context: ServerRenderContext, child: PageContent): PageContent {
  if (Array.isArray(child)) return child.map((item) => signalChild(context, item));
  if (!isSignal(child)) return child;
  const index = context.data.signals.push(child) - 1;
  return h(
    Fragment,
    null,
    comment(`fresh-signal:${index}`),
    child.peek() as PageContent,
    comment('/fresh-signal'),
  );
}

function bindProps(context: ServerRenderContext, vnode: VNode): void {
  const props: Record<string, unknown> = { ...vnode.props };
  const signals: Record<string, number> = {};
  const events: BootData['events'][number] = [];
  for (const [key, value] of Object.entries(props)) {
    if (key === 'children') {
      props.children = signalChild(context, vnode.props.children);
    } else if (key === 'f-client-nav') {
      if (value != null && String(value) !== 'false') context.clientNav = true;
      if (typeof value === 'boolean') props[key] = String(value);
    } else if (isSignal(value)) {
      props[key] = value.peek();
      signals[key] = context.data.signals.push(value) - 1;
    } else if (/^on[A-Z]/.test(key) && typeof value === 'function') {
      if (!isExport(value) && !('__FRESH_FROM_FACTORY' in value)) {
        throw new TypeError(`Unmarked ${key} handler outside an island`);
      }
      events.push({ event: key, handler: value });
      delete props[key];
    }
  }
  if (events.length) props['f-eh'] = String(context.data.events.push(events) - 1);
  if (Object.keys(signals).length) props['f-s'] = JSON.stringify(signals);
  const original = vnode.props;
  context.originals.set(vnode, () => {
    vnode.props = original;
  });
  vnode.props = { children: original.children, ...props };
}

function before(context: ServerRenderContext, vnode: VNode): void {
  const Component = vnode.type;
  if (Component === Head) {
    context.originals.set(vnode, () => {
      vnode.type = Component;
    });
    vnode.type = (props) => context.markHead(props.children);
  } else if (Component === Partial) {
    if (context.inIsland) throw new TypeError('A partial cannot be nested inside an island');
    const { name } = vnode.props as { name?: string };
    if (name && context.regions.has(name)) throw new TypeError(`Duplicate partial: ${name}`);
    if (name) context.regions.add(name);
    context.partialDepth++;
  } else if (context.inIsland) {
    return;
  } else if (typeof Component === 'string') {
    bindProps(context, vnode);
  } else if (isExport(Component)) {
    const index = context.data.islands.push({ Component, props: vnode.props }) - 1;
    const key = vnode.key == null
      ? ''
      : ':' + encodeURIComponent(String(vnode.key)).replaceAll('-', '%2D');
    context.inIsland = true;
    context.originals.set(vnode, () => {
      vnode.type = Component;
      context.inIsland = false;
    });
    vnode.type = (props) =>
      h(
        Fragment,
        null,
        comment(`fresh-island:${index}${key}`),
        h(Component, props),
        comment('/fresh-island'),
      );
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
    const context = storage.getStore();
    if (context) {
      if (vnode.type === Partial) context.partialDepth--;
      context.originals.get(vnode)?.();
      context.originals.delete(vnode);
    }
    diffed?.(vnode);
  };
}

export function withRenderContext<T>(context: ServerRenderContext, render: () => T): T {
  install();
  return storage.run(context, render);
}

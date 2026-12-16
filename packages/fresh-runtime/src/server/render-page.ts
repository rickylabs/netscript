// Adapted from @frsh/fresh dist/server/render.js. See THIRD_PARTY_NOTICES.md.
import { Fragment, h, isValidElement, toChildArray, type VNode } from 'preact';
// Deno only resolves Preact's optional SSR peer when it is part of the module graph.
// Render via compat so this package uses Preact 11 even in Fresh 2 workspaces.
import 'preact-render-to-string';
import { renderToReadableStream, renderToString } from 'preact/compat/server';
import type {
  AppConfig,
  HandlerContext,
  PageComponent,
  PageContent,
  PageProps,
} from '../domain/types.ts';
import { HeadCollector } from '../runtime/components.ts';
import { ServerRenderContext, withRenderContext } from './render-hooks.ts';
import { renderPartial } from './render-partial.ts';
import { bootScript } from './serialization.ts';

class HeadBuffer {
  #entries = new Map<string | number, PageContent>();

  collect = (children: PageContent): void => {
    for (const item of toChildArray(children)) {
      if (!isValidElement(item)) continue;
      if (item.type === Fragment) {
        this.collect(item.props.children);
        continue;
      }
      const { id, name, rel } = item.props as Record<string, unknown>;
      let key: string | number = this.#entries.size;
      if (item.type === 'title' || item.type === 'base') key = item.type;
      else if (item.key != null) key = 'key:' + item.key;
      else if (id) key = 'id:' + id;
      else if (item.type === 'meta' && name) key = 'name:' + name;
      else if (item.type === 'link' && (rel === 'canonical' || rel === 'manifest')) key = rel;
      this.#entries.set(key, item);
    }
  };

  render(): string {
    if (!this.#entries.size) return '';
    return renderToString(h(Fragment, null, ...this.#entries.values()));
  }
}

function opening(html: string, head: string): string {
  if (html.startsWith('<html')) html = '<!DOCTYPE html>' + html;
  const end = html.indexOf('</head>');
  if (end === -1) return head + html;
  let start = html.slice(0, end);
  if (head.includes('<title')) start = start.replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '');
  return start + head + html.slice(end);
}

function closing(html: string, script: string): string {
  const end = html.lastIndexOf('</body>');
  return end === -1 ? html + script : html.slice(0, end) + script + html.slice(end);
}

// Keep the opening head and the closing body tag available for server contributions.
// A shell without a head falls back to buffering. Late Suspense metadata belongs to S2.
function streamDocument<Props>(
  tree: VNode<Props>,
  signal: AbortSignal,
  head: HeadBuffer,
  script: () => string,
): ReadableStream<Uint8Array> {
  const source = renderToReadableStream(tree, { signal });
  let pending = '';
  let opened = false;
  const decoder = new TextDecoder();
  return source.pipeThrough(
    new TransformStream<Uint8Array, string>({
      transform(chunk, controller) {
        pending += decoder.decode(chunk, { stream: true });
        if (!opened) {
          if (!pending.includes('</head>')) return;
          pending = opening(pending, head.render());
          opened = true;
        }
        const end = pending.lastIndexOf('</body>');
        const cut = end < 0 ? pending.length - 7 : end;
        if (cut > 0) {
          controller.enqueue(pending.slice(0, cut));
          pending = pending.slice(cut);
        }
      },
      flush(controller) {
        pending += decoder.decode();
        controller.enqueue(closing(opened ? pending : opening(pending, head.render()), script()));
      },
    }),
  ).pipeThrough(new TextEncoderStream());
}

// Native async server components and legacy page(ctx) callbacks produce a tree before
// SSR. Keep ordinary components in Preact's tree so hooks and providers work normally.
export async function component<State, Data>(
  render: PageComponent<Data, State>,
  props: PageProps<Data, State>,
  callback = false,
): Promise<PageContent> {
  if (callback || Object.prototype.toString.call(render) === '[object AsyncFunction]') {
    return await render(props);
  }
  return h(() => {
    const node = render(props);
    if (node instanceof Promise) {
      throw new TypeError('Declare a promise-returning page or layout as async');
    }
    return node;
  }, null);
}

export function renderPage<State, Data>(
  ctx: HandlerContext<State>,
  data: Data,
  page: PageComponent<Data, State>,
  layouts: readonly PageComponent<unknown, State>[],
  config: AppConfig<State>,
  legacyPage = false,
): Promise<string | ReadableStream<Uint8Array>> {
  const context = new ServerRenderContext(ctx.isPartial);
  return withRenderContext(context, async () => {
    const head = new HeadBuffer();
    const props = { ...ctx, data };
    let inner = await component(page, { ...props, Component: () => null }, legacyPage);
    for (const wrap of [...layouts].reverse().concat(config.app ?? [])) {
      const content = inner;
      const Component = () => content;
      inner = await component(wrap, { ...props, Component, children: h(Component, null) });
    }
    ctx.req.signal.throwIfAborted();
    if (!config.app) inner = h('html', null, h('head', null), h('body', null, inner));
    const tree = h(HeadCollector.Provider, { value: head.collect }, inner);
    const script = () => bootScript(context.page, config.assets);
    if (config.stream && !ctx.isPartial) return streamDocument(tree, ctx.req.signal, head, script);
    const html = renderToString(tree);
    const metadata = head.render();
    if (ctx.isPartial && context.regions.size) {
      return renderPartial(html, metadata, context, config.assets);
    }
    return closing(opening(html, metadata), script());
  });
}

// Adapted from @frsh/fresh dist/server/render.js. See THIRD_PARTY_NOTICES.md.
import { channel } from 'node:diagnostics_channel';
import { env } from 'node:process';
import { Fragment, h, type VNode } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { renderToReadableStream } from 'preact-render-to-string/stream';
import type {
  AppConfig,
  HandlerContext,
  PageComponent,
  PageContent,
  PageProps,
} from '../domain/types.ts';
import { ServerRenderContext, withRenderContext } from './render-hooks.ts';
import { renderPartial } from './render-partial.ts';
import { bootScript } from './serialization.ts';

function configuredSsrPasses(raw: string | undefined): 1 | 2 {
  const value = raw?.trim();
  if (!value || value === '1') return 1;
  if (value === '2') return 2;
  throw new RangeError(`NETSCRIPT_FRESH_SSR_PASSES must be "1" or "2", received "${raw}"`);
}

const DEFAULT_SSR_PASSES: 1 | 2 = configuredSsrPasses(env.NETSCRIPT_FRESH_SSR_PASSES);
let twoPassSeq = 0;

function opening(html: string, head: string, direct: boolean): string {
  // Inspect the rendered shell once. A component passed to ctx.render can
  // return either a complete document or just the content for the body.
  // preact-render-to-string >=6.8.4 already prepends `<!DOCTYPE html>` when
  // streaming an `<html>` root; preserve it without double-wrapping.
  if (/^<html(?:\s|>)/i.test(html)) html = '<!DOCTYPE html>' + html;
  else if (direct && !/^<!DOCTYPE\s+html>\s*<html(?:\s|>)/i.test(html)) {
    return '<!DOCTYPE html><html><head>' + head + '</head><body>' + html + '</body></html>';
  }
  const end = html.indexOf('</head>');
  if (end === -1) return head + html;
  return html.slice(0, end) + head + html.slice(end);
}

function closing(html: string, script: string): string {
  const end = html.lastIndexOf('</body>');
  return end === -1 ? html + script : html.slice(0, end) + script + html.slice(end);
}

// Preact emits a complete shell first and a complete subtree per Suspense
// resolution. Hold only the closing tags while it delivers the deferred chunks.
function renderPageStream<Props>(
  tree: VNode<Props>,
  signal: AbortSignal,
  context: ServerRenderContext,
  script: () => string,
): ReadableStream<Uint8Array> {
  const producer = new AbortController();
  const stop = () => producer.abort(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  const source = renderToReadableStream(tree, {
    signal: producer.signal,
    // Preact recovers individual boundaries and reports them through onError.
    // Fatal shell errors still reject both the reader and allReady.
    onError(error: unknown) {
      if (producer.signal.aborted) return;
      context.boundaries?.failRetry();
      channel('netscript.fresh.render.error').publish(error);
    },
  });
  const detach = () => signal.removeEventListener('abort', stop);
  source.allReady.then(detach, detach);
  const reader = source.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let first = true;
  let suffix = '';
  let delta = '';
  return new ReadableStream({
    async pull(controller) {
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          await source.allReady;
          reader.releaseLock();
          signal.throwIfAborted();
          suffix = decoder.decode() + suffix;
          controller.enqueue(encoder.encode(closing(suffix, delta + script())));
          controller.close();
          return;
        }
        let chunk;
        try {
          chunk = context.extract(decoder.decode(value, { stream: true }));
        } catch (error) {
          // A protocol failure can happen while other boundaries are pending.
          producer.abort(error);
          await reader.cancel(error);
          reader.releaseLock();
          throw error;
        }
        let html = chunk.html;
        if (first) {
          html = opening(html, chunk.head, context.pageDocument);
          first = false;
        } else if (chunk.head) {
          context.clientNav = true;
          delta += '<template data-fresh-head>' + chunk.head + '</template>';
        }
        const end = html.search(/<\/body>\s*(?:<\/html>)?\s*$/i);
        if (end !== -1) {
          suffix = html.slice(end);
          html = html.slice(0, end);
        }
        if (html) {
          controller.enqueue(encoder.encode(html));
          return;
        }
      }
    },
    async cancel(reason) {
      detach();
      producer.abort(reason);
      await reader.cancel(reason);
      reader.releaseLock();
    },
  });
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
  legacyPage: boolean | 'document' = false,
): Promise<string | ReadableStream<Uint8Array>> {
  const context = new ServerRenderContext(
    ctx.isPartial,
    config.stream && !ctx.isPartial,
    legacyPage === 'document',
  );
  return withRenderContext(context, async () => {
    const props = { ...ctx, data };
    let inner = await component(page, { ...props, Component: () => null }, legacyPage === true);
    for (const wrap of [...layouts].reverse()) {
      const content = inner;
      const Component = () => content;
      inner = await component(wrap, { ...props, Component, children: h(Component, null) });
    }
    ctx.req.signal.throwIfAborted();
    const script = () =>
      bootScript(
        context.page,
        config.assets,
        false,
        context.clientNav && !!config.assets?.['fresh/internal/client'],
      );
    if (DEFAULT_SSR_PASSES === 2 && (!config.stream || ctx.isPartial)) {
      // Benchmark-only causal A/B toggle (NETSCRIPT_FRESH_SSR_PASSES=2) replicating upstream
      // Fresh 3's two-pass split on non-streaming routes (no-op when streaming; invalid values
      // fail fast at import): Pass 1 renders page + layouts; Pass 2 renders the outer shell around
      // a unique sentinel and splices Pass 1 HTML into place. Because Pass 1 runs outside the shell,
      // shell-owned Context providers and shell-first island indices only apply to the default
      // single-pass production path.
      const pageHtml = renderToString(h(Fragment, null, inner));
      let combined = pageHtml;
      if (config.app || legacyPage !== 'document') {
        const sentinel = `__NETSCRIPT_FRESH_TWO_PASS_BODY_${++twoPassSeq}__`;
        const Component = () => sentinel;
        const shell = config.app
          ? await component(config.app, { ...props, Component, children: sentinel })
          : h('html', null, h('head', null), h('body', null, sentinel));
        const shellHtml = renderToString(h(Fragment, null, shell));
        combined = shellHtml.replaceAll(sentinel, () => pageHtml);
      }
      const { html, head: metadata } = context.extract(combined);
      if (ctx.isPartial && context.regions.size) {
        return renderPartial(html, metadata, context, config.assets);
      }
      return closing(opening(html, metadata, context.pageDocument), script());
    }
    if (config.app) {
      const content = inner;
      const Component = () => content;
      inner = await component(config.app, { ...props, Component, children: h(Component, null) });
    } else if (legacyPage !== 'document') {
      inner = h('html', null, h('head', null), h('body', null, inner));
    }
    const tree = h(Fragment, null, inner);
    if (config.stream && !ctx.isPartial) {
      return renderPageStream(tree, ctx.req.signal, context, script);
    }
    const { html, head: metadata } = context.extract(renderToString(tree));
    if (ctx.isPartial && context.regions.size) {
      return renderPartial(html, metadata, context, config.assets);
    }
    return closing(opening(html, metadata, context.pageDocument), script());
  });
}

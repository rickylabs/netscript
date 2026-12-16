/**
 * Server-only support for generated file routes.
 *
 * @module
 */
import { Fragment, h } from 'preact';
import type { PageComponent } from '../domain/types.ts';
import { Head } from '../runtime/components.ts';
import { App, renderingDefaults } from '../server/app.ts';
import { component } from '../server/render-page.ts';

export { App };

/** Create a router that links the client entry and stylesheet graph in the document shell. */
export function fileApp<State extends object = Record<string, unknown>>(
  assets: Readonly<Record<string, string>>,
  styles: readonly string[],
  shell?: PageComponent<unknown, State>,
  root?: App<State>,
): App<State> {
  const { app, stream, assets: configured } = root ? renderingDefaults(root) : {};
  const render = shell ?? app;
  const entries = { ...configured, ...assets };
  const client = entries['entry.client'];
  if (!styles.length && !client) return new App({ assets: entries, stream, app: render });
  return new App<State>({
    assets: entries,
    stream,
    app: async (props) => {
      const links = styles.map((href) => h('link', { rel: 'stylesheet', href }));
      const head = h(Head, null, ...links, client && h('script', { type: 'module', src: client }));
      const content = render
        ? await component(render, props)
        : h('html', null, h('head', null), h('body', null, props.children));
      return h(Fragment, null, head, content);
    },
  });
}

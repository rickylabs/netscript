/**
 * Server-only support for generated file routes.
 *
 * @module
 */
import { Fragment, h } from 'preact';
import type { PageComponent } from '../domain/types.ts';
import { Head } from '../runtime/components.ts';
import { App } from '../server/app.ts';

export { App };

/** Create a router that links the client entry and stylesheet graph in the document shell. */
export function fileApp(
  assets: Readonly<Record<string, string>>,
  styles: readonly string[],
  shell?: PageComponent<unknown, Record<string, unknown>>,
): App {
  if (!styles.length && !assets['entry.client']) return new App({ assets, app: shell });
  return new App({
    assets,
    app: (props) => {
      const links = styles.map((href) => h('link', { rel: 'stylesheet', href }));
      const client = assets['entry.client'];
      const head = h(Head, null, ...links, client && h('script', { type: 'module', src: client }));
      const content = shell
        ? h(shell, props)
        : h('html', null, h('head', null), h('body', null, props.children));
      return h(Fragment, null, head, content);
    },
  });
}

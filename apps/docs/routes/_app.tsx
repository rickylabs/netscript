import type { ComponentType, VNode } from 'preact';
import { Layout } from '../components/layout.tsx';
import { findManifestPage, logicalPage, site } from '../site.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import theme from '../theme.json' with { type: 'json' };
const forms = Object.fromEntries(
  Object.entries(theme.settings).filter(([name]) =>
    [
      'buttons',
      'fields',
      'checks',
      'switches',
      'choices',
      'tabs',
      'badges',
      'menus',
      'dialogs',
      'messages',
      'paging',
      'meters',
      'steps',
      'dates',
      'avatars',
      'empty',
      'focus',
    ].includes(name)
  ).map(([name, value]) => ['data-form-' + name, value]),
);
/** Sets the stored or preferred scheme before the first paint. */
const SCHEME_SCRIPT =
  `(function(){var s;try{s=localStorage.getItem('ns-theme')}catch(e){}if(s!=='light'&&s!=='dark'){s=matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'}document.documentElement.setAttribute('data-scheme',s)})()`;

/** The browser loads this file before it reads the styles, so the text changes its font early. */
const TEXT_FONT = 'fonts/host-grotesk-latin.woff2';

/** The document around every page. */
export default function App({ Component, url }: { Component: ComponentType; url: URL }): VNode {
  const page = findManifestPage(url);
  const path = logicalPage(url);
  const title = page?.title ?? (path === '/explore/' ? 'System Explorer' : 'Benchmarks');
  const asset = (name: string) => resolveDocsUrl(site.baseUrl, '/' + name);
  const [language, flavor] = theme.theme.split('-');
  return (
    <html lang='en' data-theme={language} data-flavor={flavor} data-scheme='light' {...forms}>
      <head>
        <meta charSet='utf-8' />
        <meta name='viewport' content='width=device-width, initial-scale=1' />
        {(site.preview || page?.indexingPolicy === 'noindex') && (
          <meta name='robots' content='noindex' />
        )}
        <meta name='netscript-version' content={site.version} />
        <title>{title} | NetScript</title>
        <meta name='description' content={page?.description ?? title} />
        <link rel='icon' href={asset('docs-favicon.svg')} />
        <link
          rel='preload'
          href={asset(TEXT_FONT)}
          as='font'
          type='font/woff2'
          crossOrigin='anonymous'
        />
        <script
          // deno-lint-ignore react-no-danger -- static scheme selection before first paint
          dangerouslySetInnerHTML={{ __html: SCHEME_SCRIPT }}
        />
        <link rel='stylesheet' href={asset(site.styles[path])} />
      </head>
      <body>
        <Layout site={site} page={page} path={path}>
          <Component />
        </Layout>
      </body>
    </html>
  );
}

import type { ComponentType, VNode } from 'preact';
import { Layout } from '../components/layout.tsx';
import { HUB_INTRO, HUB_PATH, HUB_TITLE } from '../content/hub-model.ts';
import { DESCRIPTION, HEADLINE, TITLE } from '../landing/page.ts';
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

/** The pages of this app that the manifest does not know. */
const OWN_PAGES: Readonly<Record<string, readonly [name: string, description?: string]>> = {
  '/benchmarks/': ['Benchmarks'],
  '/explore/': ['System Explorer'],
  [HUB_PATH]: [HUB_TITLE, HUB_INTRO],
};

/** The browser loads this file before it reads the styles, so the text changes its font early. */
const TEXT_FONT = 'fonts/host-grotesk-latin.woff2';

/** The document around every page. */
export default function App({ Component, url }: { Component: ComponentType; url: URL }): VNode {
  const page = findManifestPage(url);
  const path = logicalPage(url);
  const isLanding = path === '/';
  const isBuilder = path === '/create/';
  const [ownName, ownDescription] = OWN_PAGES[path] ?? [];
  const name = page?.title ?? ownName ?? 'NetScript';
  const title = isLanding ? TITLE : `${name} | NetScript`;
  const description = isLanding ? DESCRIPTION : page?.description ?? ownDescription ?? name;
  const asset = (name: string) => resolveDocsUrl(site.baseUrl, '/' + name);
  // A site that shows a preview of the link needs the whole address.
  const address = (path: string) => new URL(resolveDocsUrl(site.baseUrl, path), site.baseUrl).href;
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
        <title>{title}</title>
        <meta name='description' content={description} />
        <meta property='og:site_name' content='NetScript' />
        <meta property='og:title' content={isLanding ? HEADLINE : name} />
        <meta property='og:description' content={description} />
        <meta property='og:type' content={isLanding ? 'website' : 'article'} />
        <meta property='og:url' content={address(path)} />
        {isLanding && (
          <>
            <meta property='og:image' content={address('/landing/card.png')} />
            <meta property='og:image:width' content='1200' />
            <meta property='og:image:height' content='630' />
            <meta property='og:image:alt' content={HEADLINE} />
            <meta name='twitter:card' content='summary_large_image' />
          </>
        )}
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
        {isLanding || isBuilder ? <Component /> : (
          <Layout site={site} page={page} path={path}>
            <Component />
          </Layout>
        )}
      </body>
    </html>
  );
}

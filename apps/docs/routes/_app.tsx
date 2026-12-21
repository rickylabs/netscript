import type { ComponentType, VNode } from 'preact';
import { Layout } from '../components/layout.tsx';
import type { Page } from '../content/page.ts';
import { findManifestPage, findPage, site } from '../site.ts';

/** Sets the stored or preferred scheme before the first paint. */
const SCHEME_SCRIPT =
  `(function(){var s;try{s=localStorage.getItem('ns-theme')}catch(e){}if(s!=='light'&&s!=='dark'){s=matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'}document.documentElement.setAttribute('data-scheme',s)})()`;

/** The browser loads this file before it reads the styles, so the text changes its font early. */
const TEXT_FONT = 'fonts/host-grotesk-latin.woff2';

/** The document around every page. */
export default function App({ Component, url }: { Component: ComponentType; url: URL }): VNode {
  const article = findManifestPage(url);
  const page = article ? undefined : findPage(url);
  const builder = page?.builder;
  const styles = page && site.styles?.[page.key];
  return (
    <html lang='en' data-theme='netscript' data-scheme='light'>
      <head>
        <meta charSet='utf-8' />
        <meta name='viewport' content='width=device-width, initial-scale=1' />
        {(site.preview || article?.indexingPolicy === 'noindex') && (
          <meta name='robots' content='noindex' />
        )}
        <meta name='netscript-version' content={site.version} />
        {builder && (
          <style>
            {'.docs-builder{--docs-topbar-height:var(--docs-header)}@media(min-width:1200px){.docs-builder{padding-right:var(--docs-page)}}.ns-sr-only{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}'}
          </style>
        )}
        <title>{article?.title ?? titleOf(page)}</title>
        {(article || page) && (
          <meta name='description' content={article?.description ?? page?.frontMatter.task} />
        )}
        <link
          rel='preload'
          href={new URL(TEXT_FONT, site.baseUrl).pathname}
          as='font'
          type='font/woff2'
          crossOrigin='anonymous'
        />
        <script
          // deno-lint-ignore react-no-danger -- static constant run before paint, not user input
          dangerouslySetInnerHTML={{ __html: SCHEME_SCRIPT }}
        />
        {styles && (
          // deno-lint-ignore react-no-danger -- files of this app, not user input
          <style data-page dangerouslySetInnerHTML={{ __html: styles }} />
        )}
      </head>
      <body>
        {article ? <Component /> : (
          <Layout site={site} page={page}>
            <Component />
          </Layout>
        )}
      </body>
    </html>
  );
}

function titleOf(page: Page | undefined): string {
  if (!page) return 'NetScript docs';
  const { title, type } = page.frontMatter;
  return type === 'home' ? title : `${title} | NetScript docs`;
}

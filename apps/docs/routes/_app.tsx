import type { ComponentType, VNode } from 'preact';
import { Layout } from '../components/layout.tsx';
import { findPage, site } from '../site.ts';

/** Sets the stored or preferred scheme before the first paint. */
const SCHEME_SCRIPT =
  `(function(){var s;try{s=localStorage.getItem('ns-theme')}catch(e){}if(s!=='light'&&s!=='dark'){s=matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'}document.documentElement.setAttribute('data-scheme',s)})()`;

/** The browser loads this file before it reads the styles, so the text changes its font early. */
const TEXT_FONT = 'fonts/host-grotesk-latin.woff2';

/** The document around every page. */
export default function App({ Component, url }: { Component: ComponentType; url: URL }): VNode {
  const page = findPage(url);
  const builder = page?.builder;
  return (
    <html lang='en' data-theme='netscript' data-scheme='light'>
      <head>
        <meta charSet='utf-8' />
        <meta name='viewport' content='width=device-width, initial-scale=1' />
        {site.preview && <meta name='robots' content='noindex' />}
        <meta name='netscript-version' content={site.version} />
        {builder && (
          <style>
            {'.docs-builder{--docs-topbar-height:var(--docs-header)}@media(min-width:1200px){.docs-builder{padding-right:var(--docs-page)}}.ns-sr-only{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}'}
          </style>
        )}
        <title>{page ? `${page.frontMatter.title} | NetScript docs` : 'NetScript docs'}</title>
        {page && <meta name='description' content={page.frontMatter.task} />}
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
      </head>
      <body>
        <Layout site={site} page={page}>
          <Component />
        </Layout>
      </body>
    </html>
  );
}

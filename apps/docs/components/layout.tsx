import { Icon, IconProvider } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import type { ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import type { Site } from '../site.ts';
import { Channels, ReleaseNote } from './channels.tsx';
import { Contents } from './contents.tsx';
import { Footer } from './footer.tsx';
import { Header } from './header.tsx';
import { DOCS_ICONS } from './icons.ts';
import { isWide, sectionsOf } from './page.ts';
import { Sections } from './sections.tsx';

/** Brings the current page into the view of a long list before the first paint. */
const SHOW_CURRENT =
  `(function(){var n=document.querySelector('.docs-nav'),c=n.querySelector('[aria-current]');if(c&&c.offsetTop>n.clientHeight-96)n.scrollTop=c.offsetTop-n.clientHeight/2})()`;

/** The frame of every page: header, pages of the section, article, sections of the page, footer. */
export function Layout(
  { site, page, path, children }: {
    site: Site;
    page?: ManifestPage;
    path: string;
    children: VNode;
  },
): VNode {
  const url = (to: string) => resolveDocsUrl(site.baseUrl, to);
  const lane = page && site.navigation.navLanes.find(({ id }) => id === page.lane);
  const wide = isWide(page);
  const rootOnly = !page;
  const hasSections = sectionsOf(page).length > 0;
  // The page itself has its name in the title below, so the visible line shows only the way to it,
  // while keeping direct children (including Home and current page) for screen readers and previews.
  const [home, ...rest] = page?.breadcrumbs ?? [];
  const here = rest.pop();
  const trail = rest.filter(({ label }) => label !== lane!.label);
  if (lane) trail.unshift({ label: lane.label, href: lane.href });
  const sections = page && (
    <aside class='docs-toc' aria-label='Sections and tools of this page'>
      {hasSections && <b>On this page</b>}
      <Sections page={page} url={url} />
    </aside>
  );
  return (
    <IconProvider iconSet={DOCS_ICONS}>
      <a href='#main-content' class='docs-skip'>Skip to content</a>
      <Header {...{ site, lane, path, rootOnly, hasSections, url }} />
      <div class={wide ? 'docs-wrap docs-page docs-page--wide' : 'docs-wrap docs-page'}>
        {!wide && (
          <>
            <aside class='docs-nav'>
              <nav aria-label={lane!.label + ' navigation'}>
                <Contents lane={lane!} path={path} url={url} />
              </nav>
            </aside>
            <script
              // deno-lint-ignore react-no-danger -- static script that runs before the first paint
              dangerouslySetInnerHTML={{ __html: SHOW_CURRENT }}
            />
          </>
        )}
        <main id='main-content' data-base={url('/')}>
          {hasSections && (
            <div class='docs-mobile-toc'>
              <details data-ns-disclosure='sheet' data-side='bottom' data-close-label='Close'>
                <summary title='On this page'>
                  <Icon name='contents' size={18} />
                  <span data-current-section>On this page</span>
                  <Icon name='chevron-down' size={18} />
                </summary>
                <div class='ns-sheet__body'>
                  <Sections page={page!} url={url} />
                </div>
              </details>
            </div>
          )}
          <div class='docs-trail'>
            {!wide && (
              <nav class='docs-breadcrumb' aria-label='Breadcrumb'>
                {home && <span class='docs-sr'>{home.label}</span>}
                {trail.map(({ href, label }) =>
                  href
                    ? <a key={label} href={url(href)}>{label}</a>
                    : <span key={label}>{label}</span>
                )}
                {here && <span class='docs-sr' aria-current='page'>{here.label}</span>}
              </nav>
            )}
            {wide && page && (
              <nav aria-label='Breadcrumb' hidden>
                {page.breadcrumbs.map(({ label }) => <span key={label}>{label}</span>)}
              </nav>
            )}
            <ReleaseNote site={site} rootOnly={rootOnly} />
            <Channels site={site} rootOnly={rootOnly} place='page' />
          </div>
          {children}
          {wide && sections}
          <Footer url={url} />
        </main>
        {!wide && sections}
      </div>
    </IconProvider>
  );
}

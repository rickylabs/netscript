import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import type { ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';
import { sectionsOf } from './page.ts';

/** The name before a dash is enough in a list. A numbered step keeps its whole title. */
const shorten = (title: string) => /^Step \d/.test(title) ? title : title.split(' — ')[0];

/** The sections of a page and its tools. The script marks the section that is read. */
export function Sections(
  { page, url }: { page: ManifestPage; url: (to: string) => string },
): VNode {
  const sections = sectionsOf(page);
  return (
    <>
      {sections.length > 0 && (
        <nav class='docs-sections' aria-label='On this page'>
          <ul class='docs-strand'>
            {sections.map(({ id, level, text }) => (
              <li key={id}>
                <a href={url(page.logicalUrl + '#' + id)} data-level={level}>{shorten(text)}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <div class='docs-page-tools'>
        {page.markdownTwin && (
          <a class='docs-twin' href={url('/' + page.markdownTwin.outputRelativePath)}>
            <Icon name='file-text' size={18} />View as Markdown
          </a>
        )}
        <a href='#main-content'>
          <Icon name='arrow-up' size={18} />Back to top
        </a>
      </div>
    </>
  );
}

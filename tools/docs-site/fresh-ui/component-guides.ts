/** What the page of a component explains beside its props, for components without a contract. */
export interface ComponentGuide {
  /** Sections below the example, with their headings, as HTML. */
  readonly sections: string;
  readonly keyboard: readonly (readonly [key: string, action: string])[];
  readonly accessibility: string;
}

const IN_A_LAYOUT = `<LinkPreview />
<main data-link-preview>
  <Component />
</main>`;

const OWN_READER = `import LinkPreview from '@app/islands/ui/LinkPreview.tsx';
import type { ReadSection } from '@app/lib/link-preview/read.ts';

/** Shows the state of an order in place of its first sentences. */
const readOrder: ReadSection = (page) => {
  const title = page.querySelector('h1')?.textContent;
  const state = page.querySelector('[data-order-state]')?.textContent;
  return title && state ? { place: 'Orders', title, text: state } : undefined;
};

export default function OrderPreview() {
  return <LinkPreview read={readOrder} />;
}`;

const code = (value: string): string =>
  `<pre><code class="language-tsx">${
    value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  }</code></pre>`;

export const COMPONENT_GUIDES: Readonly<Record<string, ComponentGuide>> = {
  'link-preview': {
    sections: `<h2 id="which-links">Which links</h2>
<p>One <code>LinkPreview</code> in the layout serves all pages. <code>data-link-preview</code> on a
part of a page marks the links in its sentences. On a link, it marks that link.
<code>data-link-preview={false}</code> takes the mark away.</p>
${code(IN_A_LAYOUT)}
<p>A link that changes something gets <code>data-link-preview={false}</code>, or better, is a form
with POST. Links to another origin, downloads, files and links with <code>target</code> or
<code>rel="nofollow"</code> have no preview. The same goes for an address with a word such as
<code>logout</code> or <code>delete</code>.</p>
<h2 id="fresh-data">Fresh data</h2>
<p>The preview loads the page behind the link, and the click opens that page.
<code>Cache-Control: max-age</code> says how long a loaded page counts as fresh, up to five minutes.
A page without it counts as fresh while its preview is open and for ten seconds after. With
<code>no-cache</code> or <code>no-store</code>, the ten seconds fall away. Another page, a form or a
request of an island ends the time earlier.</p>
<h2 id="what-a-reader-gets">What a reader gets</h2>
<div class="ns-api-table-wrap" tabindex="0" role="region" aria-label="What a reader gets"><table class="ns-api-table" data-variant="object"><thead><tr><th scope="col">With</th><th scope="col">On a marked link</th></tr></thead><tbody>
<tr><td class="ns-api-table__identity">Mouse or trackpad</td><td class="ns-api-table__desc">The preview opens when the pointer rests on the link for 0.1 seconds.</td></tr>
<tr><td class="ns-api-table__identity">Keyboard</td><td class="ns-api-table__desc">The preview opens with the focus.</td></tr>
<tr><td class="ns-api-table__identity">Touch</td><td class="ns-api-table__desc">A tap opens the page. Nothing loads before it.</td></tr>
<tr><td class="ns-api-table__identity">Save-Data or reduced data</td><td class="ns-api-table__desc">A click opens the page. Nothing loads before it.</td></tr>
<tr><td class="ns-api-table__identity">Reduced motion</td><td class="ns-api-table__desc">The preview opens at once, without its movement.</td></tr>
</tbody></table></div>
<h2 id="own-content">Own content</h2>
<p>A preview shows the section behind the hash of its link, or the start of the page. For something
else, pass <code>read</code> from an island of your app. It gets the loaded page and the link.
Without a result, the link has no preview.</p>
${code(OWN_READER)}`,
    keyboard: [
      ['Tab', 'Moves to the next link and opens its preview'],
      ['Enter', 'Opens the page'],
      ['Escape', 'Closes the preview. The focus stays on the link'],
    ],
    accessibility:
      'The preview describes its link, so a screen reader reads it after the text of the link. The Tab key goes from link to link and never into a preview. The pointer can move into it.',
  },
};

import { hydrate, render } from 'preact';
import { PAGES } from './charts.tsx';
import { pageOptions } from './page.tsx';

const charts = PAGES[pageOptions(new URL(location.href)).page];
const different: string[] = [];

/** WebKit writes a comma after the day of the week, and the server writes none. */
const COMMAS = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
})
  .format(0).includes(',');

/** The HTML of an element without what each render and each language data writes in its own way. */
function normalized(source: HTMLElement): string {
  // The page keeps its own values, because the styles need them.
  const element = source.cloneNode(true) as HTMLElement;
  for (const styled of element.querySelectorAll<HTMLElement>('[style]')) {
    // The language data of two browsers writes 1K and 1k, or 1B and 1bn, so its length differs too.
    if (styled.matches('[data-part="centre"]')) styled.style.removeProperty('--digits');
    styled.style.cssText = `${styled.style.cssText}`;
  }
  const html = element.innerHTML.replace(/(\d) ?(?:[kK]|[mM]|bn|B)(?=\W)/g, '$1 short');
  return COMMAS ? html.replace(/\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat), /g, '$1 ') : html;
}

for (const island of document.querySelectorAll<HTMLElement>('[data-island]')) {
  const name = island.dataset.island ?? '';
  const Chart = charts[name];
  // The first render of an island must equal the HTML of the server. Effects run later.
  const first = document.createElement('section');
  render(<Chart />, first);
  if (normalized(first) !== normalized(island)) different.push(name);
  render(null, first);
  hydrate(<Chart />, island);
}
document.documentElement.dataset.different = different.join(' ');
document.documentElement.dataset.hydrated = '';

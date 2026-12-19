import { hydrate, render } from 'preact';
import { PAGES } from './charts.tsx';
import { pageOptions } from './page.tsx';

const charts = PAGES[pageOptions(new URL(location.href)).page];
const different: string[] = [];

/** The HTML of an element without what each render writes in its own way: spaces and ids. */
function normalized(element: HTMLElement): string {
  for (const styled of element.querySelectorAll<HTMLElement>('[style]')) {
    styled.style.cssText = `${styled.style.cssText}`;
  }
  return element.innerHTML.replace(/\bP\d+[a-z0-9]+/g, 'id');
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

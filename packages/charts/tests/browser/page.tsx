import { ChartProvider } from '@netscript/charts';
import type { VNode } from 'preact';
import { PAGES } from './charts.tsx';
import { SETTINGS } from './settings.ts';

/** What the address of a page chooses. */
export interface PageOptions {
  readonly page: string;
  readonly settings: string;
}

/** Read the options of an address. */
export function pageOptions(url: URL): PageOptions {
  return {
    page: url.searchParams.get('page') ?? 'theme',
    settings: url.searchParams.get('settings') ?? 'plain',
  };
}

/** A page of an app: the provider stands around the content, and every chart is an island. */
export function Page({ page, settings }: PageOptions): VNode {
  return (
    <ChartProvider settings={SETTINGS[settings]} locale='en-GB' timeZone='Europe/Zurich'>
      <main>
        <h1>Acme</h1>
        {Object.entries(PAGES[page]).map(([name, Chart]) => (
          <section key={name} data-island={name}>
            <Chart />
          </section>
        ))}
      </main>
    </ChartProvider>
  );
}

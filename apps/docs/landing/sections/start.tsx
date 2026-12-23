/** Start: one command, and the app that it creates. */
import type { JSX } from 'preact';
import { STARTERS } from '../data/start.ts';
import { FIRST_GUIDE, pageUrl } from '../links.ts';
import { ChapterHead, Command, Kept, Picture, SchemeSwitch, tabId, Tabs } from '../parts.tsx';

export function Start(): JSX.Element {
  const panel = 'starter';
  const [first] = STARTERS;
  return (
    <section class='sec wrap' id='start'>
      <ChapterHead title='Start'>
        Take a finished app and make it yours, or leave out <code class='nb'>--from</code>{' '}
        and start with an empty project. You need Deno, the Aspire CLI and the .NET SDK, which
        Aspire runs on.
      </ChapterHead>
      <div class='fig starter'>
        <Tabs label='Starter' panel={panel} choices={STARTERS} />
        <p class='words__text'>{first.text}</p>
        <div class='starter__command'>
          <Command>
            deno run -A jsr:@netscript/cli init <Kept>my-app</Kept>{' '}
            <Kept>
              --from <span data-starter=''>{first.value}</span>
            </Kept>
          </Command>
          <a class='btn btn--ink btn--deep' href={pageUrl(FIRST_GUIDE)}>Read the first guide</a>
        </div>
        <SchemeSwitch />
        <div
          class='starter__view'
          id={panel}
          role='tabpanel'
          aria-labelledby={tabId(panel, first.value)}
        >
          {STARTERS.map(({ value, picture }, index) => (
            <div key={value} data-on={index === 0 ? '' : undefined}>
              <Picture name={value} text={picture} width={1296} height={955} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

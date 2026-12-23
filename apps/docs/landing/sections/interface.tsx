/** The design system: one real screen in ten of the themes. */
import { Fragment, type JSX } from 'preact';
import { formatThemeCode } from '@netscript/fresh-ui/theme';
import { site } from '../../site.ts';
import { FIRST_THEME, THEMES } from '../data/themes.ts';
import { assetUrl, pageUrl } from '../links.ts';
import { ChapterHead, Command, CommandTable, Kept, Picture, SchemeSwitch } from '../parts.tsx';

/** On a phone the names stand in three even lines. */
const LAST_IN_LINE: readonly string[] = ['studio-cloud', 'cupertino'];

const codeOf = (theme: string): string => formatThemeCode({ theme, settings: {} });

export function Interface(): JSX.Element {
  const { components, blocks, themes } = site.landing.counts;
  const code = codeOf(FIRST_THEME);
  const builder = pageUrl('/create/');
  return (
    <section class='sec' id='interface'>
      <div class='wrap'>
        <ChapterHead title='Interface'>
          You don't have to build your own design system, tokens, components, widgets and charts.
          There are {components} components and {blocks}{' '}
          blocks. The ones you add are copied into your project, and you own them. Pick one of the
          {' '}
          {themes} themes, or build your own.
        </ChapterHead>
      </div>
      <div class='themes'>
        <div class='wrap themes__top'>
          <div class='words' role='group' aria-label='Theme'>
            {THEMES.map(([id, name]) => (
              <Fragment key={id}>
                <button
                  type='button'
                  value={id}
                  data-code={codeOf(id)}
                  aria-pressed={id === FIRST_THEME}
                >
                  {name}
                </button>
                {LAST_IN_LINE.includes(id) && <i />}
              </Fragment>
            ))}
          </div>
          <SchemeSwitch />
        </div>
        <div class='themes__view raised'>
          <iframe
            title='A shop dashboard built with NetScript components'
            data-src={assetUrl('assets/fresh-ui/screens/')}
          />
          <noscript>
            <Picture
              name='shop'
              text='A shop dashboard built with NetScript components'
              width={1296}
              height={955}
              schemes={['light']}
            />
          </noscript>
        </div>
        <div class='wrap themes__command'>
          <Command>
            deno run -A jsr:@netscript/cli init <Kept>my-app</Kept>{' '}
            <span class='nb' data-preset=''>--preset {code}</span>
          </Command>
          <p class='themes__links'>
            <a class='link' data-builder='' href={`${builder}?preset=${code}`}>
              Open this theme in the builder
            </a>
            <a class='link' href={builder}>See all {themes} themes</a>
          </p>
        </div>
      </div>
      <div class='wrap'>
        <CommandTable
          caption='Commands for components'
          rows={[
            [
              'deno install -gA -n netscript jsr:@netscript/cli',
              'Installs the command line, once.',
            ],
            [
              'netscript ui:add date-picker',
              'Copies an item and the parts it needs into your app.',
            ],
            ['netscript ui:add button --diff', 'Shows what differs between your copy and ours.'],
            [
              'netscript ui:update',
              "Updates the copies you haven't changed, and lists the ones you changed.",
            ],
            ['netscript ui:remove date-picker', 'Removes an item and its imports.'],
          ]}
        />
      </div>
    </section>
  );
}

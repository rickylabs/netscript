/** The components: change a value of the theme, and every one of them follows. */
import type { JSX } from 'preact';
import { formatThemeCode } from '@netscript/fresh-ui/theme';
import { site } from '../../site.ts';
import {
  BASE_THEME,
  commandOf,
  FIRST_PICKS,
  settingsOf,
  type ThemeValue,
  type ValueChoice,
  type ValueName,
  VALUES,
} from '../data/components.ts';
import { FIRST_SOURCE, presetCommand, SOURCES, TOKEN_TARGETS } from '../data/tokens.ts';
import { drawRiver } from '../client/tokens/river.ts';
import { pageUrl } from '../links.ts';
import { ChapterHead, Command, CommandTable, Docs, Drawn, PartHead, Words } from '../parts.tsx';

const SIZE = 28;

/** A corner with this radius, drawn with a thick line. */
const corner = (radius: number) => `M5 ${SIZE - 3}V${5 + radius}Q5 5 ${5 + radius} 5H${SIZE - 3}`;
const CORNERS: Readonly<Record<string, number>> = {
  sharp: 0,
  small: 4,
  medium: 8,
  large: 13,
  round: 20,
};

/** Three lines of text with this much space between them. */
const GAPS: Readonly<Record<string, number>> = { dense: 5, compact: 7, comfortable: 9.5 };

const FACES: Readonly<Record<string, string>> = {
  host: "'Host Grotesk'",
  manrope: 'Manrope',
  newsreader: 'Newsreader',
  fredoka: 'Fredoka',
};

/** What a value looks like. A font shows itself with two letters. */
const LOOKS: Readonly<
  Record<Exclude<ValueName, 'type'>, (choice: ValueChoice) => JSX.Element>
> = {
  color: ({ settings }) => <circle cx='14' cy='14' r='10' fill={settings.primary} />,
  corners: ({ id }) => <path class='own__line' d={corner(CORNERS[id])} />,
  density: ({ id }) => (
    <path
      class='own__line'
      d={[-1, 0, 1].map((row) => `M5 ${14 + row * GAPS[id]}H${row === 1 ? 17 : 23}`).join('')}
    />
  ),
  shadows: ({ id }) => (
    <>
      {id === 'soft' && <circle class='own__shadow' cx='14' cy='16' r='9.5' data-blur='soft' />}
      {id === 'float' && <circle class='own__shadow' cx='14' cy='20' r='8' data-blur='float' />}
      {id === 'offset' && <circle class='own__shadow' cx='18' cy='18' r='8.5' />}
      <circle class='own__disc' cx='13' cy='13' r='8.5' />
    </>
  ),
};

function Look({ name, choice }: { name: ValueName; choice: ValueChoice }): JSX.Element {
  if (name === 'type') return <span style={{ fontFamily: FACES[choice.id] }}>Ag</span>;
  return <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden='true'>{LOOKS[name](choice)}</svg>;
}

function Value(
  { value: { name, label, choices }, on }: { value: ThemeValue; on: boolean },
): JSX.Element {
  return (
    <div
      class='own__value'
      data-value={name}
      data-on={on ? '' : undefined}
      role='group'
      aria-label={label}
    >
      <p class='own__name' aria-hidden='true'>
        <span>{label}</span> <b>{choices[0].label}</b>
      </p>
      <div class='own__choices'>
        {choices.map((choice) => (
          <button
            key={choice.id}
            type='button'
            value={choice.id}
            aria-label={choice.label}
            aria-pressed={choice.id === FIRST_PICKS[name] ? 'true' : 'false'}
          >
            <Look name={name} choice={choice} />
          </button>
        ))}
      </div>
    </div>
  );
}

export function Components(): JSX.Element {
  const { components } = site.landing.counts;
  const builder = pageUrl('/create/');
  return (
    <section class='sec' id='components'>
      <div class='wrap'>
        <ChapterHead title='Components'>
          You own all of it.{' '}
          <Docs to='/web-layer/how-to/customize-fresh-ui/#install-more-ui-from-the-registry'>
            <code>ui:add</code>
          </Docs>{' '}
          writes the source of a component into your project, and from then on it is your code, like
          any other file you wrote. Change one value, and all{' '}
          <Docs to='/design-system/components/'>{components} components</Docs>{' '}
          follow. Change one file, and only that component does.
        </ChapterHead>
        <div class='fig own' data-builder={builder}>
          <Words
            label='Value'
            id='own-names'
            small
            choices={VALUES.map(({ name, label }) => ({ value: name, label }))}
          />
          <div class='own__values'>
            {VALUES.map((value, at) => <Value key={value.name} value={value} on={at === 0} />)}
          </div>
          <Words
            label='Kind of component'
            id='own-groups'
            choices={[
              { value: 'essentials', label: 'Essentials' },
              { value: 'charts', label: 'Charts' },
              { value: 'ai', label: 'AI' },
            ]}
          />
          <p class='own__hint'>
            Press a name, such as Buttons or Share, and this kind of component gets another form.
          </p>
          <div class='own__wall' role='group' aria-label='Components in this theme' />
          <div class='own__command'>
            <Command>{commandOf(settingsOf(FIRST_PICKS))}</Command>
            <p class='themes__links'>
              <a
                class='link'
                href={`${builder}?preset=${formatThemeCode({ theme: BASE_THEME, settings: {} })}`}
              >
                Open this theme in the builder
              </a>
            </p>
          </div>
        </div>
        <DesignTokens />
        <CommandTable
          caption='Commands for components'
          rows={[
            [
              'deno install -gA -n netscript jsr:@netscript/cli',
              'Installs the netscript command.',
            ],
            [
              'netscript ui:add date-picker',
              'Copies a component and the parts it needs into your app.',
            ],
            ['netscript ui:add button --diff', 'Shows what differs between your copy and ours.'],
            [
              'netscript ui:update',
              "Updates the copies you haven't changed, and lists the ones you changed.",
            ],
            ['netscript ui:remove date-picker', 'Removes a component and its imports.'],
          ]}
        />
      </div>
    </section>
  );
}

/** Widths for which the server draws the river. */
const RIVER_WIDTH = { wide: 1296, phone: 351 } as const;

/** Where the values can come from, and which files get them. */
function DesignTokens(): JSX.Element {
  const source = SOURCES[FIRST_SOURCE];
  const river = (width: number, narrow: boolean) =>
    drawRiver({
      width,
      narrow,
      targets: TOKEN_TARGETS.length,
      weights: SOURCES.map((_, index) => Number(index === FIRST_SOURCE)),
    });
  return (
    <>
      <PartHead id='design-tokens' title='Design tokens'>
        Every color, font, corner and shadow is a{' '}
        <Docs to='/web-layer/how-to/theme-your-app/#how-the-theme-reaches-every-page'>
          design token
        </Docs>{' '}
        in the DTCG format, and Style Dictionary builds them for light and dark. Each theme also
        brings a <Docs to='/design-system/create-your-own-theme/#design-template'>DESIGN.md</Docs>
        {' '}
        with its rules for your coding agent.
      </PartHead>
      <div class='fig river'>
        <p class='own__hint'>Press a source to see how its design gets into your project.</p>
        <div class='river__field'>
          <Drawn
            aria-hidden='true'
            width={RIVER_WIDTH.wide}
            wide={river(RIVER_WIDTH.wide, false)}
            phone={river(RIVER_WIDTH.phone, true)}
          />
          <div class='river__from' role='group' aria-label='Source of the design'>
            {SOURCES.map(({ name }, index) => (
              <button
                key={name}
                type='button'
                value={index}
                aria-pressed={index === FIRST_SOURCE ? 'true' : 'false'}
              >
                {name}
              </button>
            ))}
          </div>
          <div class='river__values' aria-hidden='true'>
            {VALUES.map(({ name, choices }) => (
              <span key={name} data-value={name}>
                <Look name={name} choice={choices[0]} />
              </span>
            ))}
          </div>
          <ul class='river__to'>
            {TOKEN_TARGETS.map(({ name, file }) => (
              <li key={file}>
                {name}
                <code>{file}</code>
              </li>
            ))}
          </ul>
        </div>
        <div class='river__source'>
          <p aria-live='polite'>{source.text}</p>
          <Command>
            {presetCommand(formatThemeCode({ theme: BASE_THEME, settings: {} }))}
          </Command>
        </div>
      </div>
    </>
  );
}

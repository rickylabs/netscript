import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import type { Drawing } from '../../content/drawings.ts';

export type ThemePickerProps = Extract<Drawing, { name: 'themes' }>;

const WIDE = { width: 1600, height: 917 };

/**
 * A list of themes beside a page of the reader's app. `client/choices.ts` changes the picture and
 * the commands. Without a script, the page shows the default theme and the link to all of them.
 */
export function ThemePicker({ themes, count, pictures, builder }: ThemePickerProps): VNode {
  const [first] = themes;
  return (
    <div class='home-picker'>
      <div>
        <fieldset class='home-picker__list'>
          <legend class='docs-sr'>Theme</legend>
          {themes.map(({ id, name, hint }) => (
            <label key={id} class='docs-raised'>
              <input
                type='radio'
                name='theme'
                value={id}
                checked={id === first.id}
                data-choice='theme'
              />
              <span>
                <img src={`${pictures}${id}.webp`} width={46} height={34} alt='' loading='lazy' />
              </span>
              <strong>{name}</strong>
              <small>{hint}</small>
            </label>
          ))}
        </fieldset>
        <label class='home-picker__select'>
          Theme
          <span class='docs-raised'>
            <select data-choice='theme'>
              {themes.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
            <Icon name='chevron-down' size={18} />
          </span>
        </label>
        <p class='home-picker__all'>
          <a href={builder}>All {count} themes</a>
          <Icon name='arrow-right' size={18} />
        </p>
      </div>
      <picture>
        <source
          media='(width < 768px)'
          srcset={`${pictures}${first.id}-light-phone.webp`}
          width={712}
          height={1314}
        />
        <img
          src={`${pictures}${first.id}-light-wide.webp`}
          {...WIDE}
          loading='lazy'
          alt={`The Members page in the theme ${first.name}, light`}
          data-theme-picture
        />
      </picture>
      <fieldset class='home-picker__scheme'>
        <legend class='docs-sr'>Scheme</legend>
        {['Light', 'Dark'].map((name) => (
          <label key={name}>
            <input
              type='radio'
              name='scheme'
              value={name.toLowerCase()}
              checked={name === 'Light'}
              data-choice='scheme'
            />
            {name}
          </label>
        ))}
      </fieldset>
    </div>
  );
}

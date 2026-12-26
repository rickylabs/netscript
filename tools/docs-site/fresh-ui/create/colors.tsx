/** The main color: the one of the theme, some to choose from, and any other one. */
import type { VNode } from 'preact';
import { BRAND_CHOICES } from '../brand-choices.ts';
import { pick } from './actions.ts';
import type { NamedColor } from './facts.ts';
import { lineBelow, useMark } from './figures.tsx';
import { act, look, nameOfColor, own, shown, theme } from './state.ts';

/** The front has room for these. The first ones that a theme does not have itself show. */
const FEW = ['Blue', 'Violet', 'Pink', 'Orange', 'Green', 'Cyan', 'Red', 'Yellow'];
const COUNT = 6;

/** A theme has one main color for light and one for dark. The scheme of the app shows one of them. */
export function InBothSchemes({ light, dark }: { light: string; dark: string }): VNode {
  if (light === dark) return <>{light}</>;
  return (
    <>
      <span data-in='light'>{light}</span>
      <span data-in='dark'>{dark}</span>
    </>
  );
}

const choices: readonly NamedColor[] = BRAND_CHOICES.map(({ label, color }) => [color, label]);

function shownChoices(mine: string | undefined, all: boolean): readonly NamedColor[] {
  if (all) return choices;
  const { light, dark } = theme().color;
  const few = FEW.filter((name) => name !== light[1] && name !== dark[1])
    .map((name) => choices.find(([, label]) => label === name)!).slice(0, COUNT);
  if (!mine || few.some(([color]) => color === mine)) return few;
  // An own color takes the last place, so the way to another color stays.
  return [...few.slice(0, -1), [mine, nameOfColor(mine) ?? mine]];
}

export function MainColors({ name, all = false }: { name: string; all?: boolean }): VNode {
  const mine = own('primary');
  const { light, dark } = theme().color;
  const host = useMark(lineBelow(18), `${look().theme} ${mine}`);
  const colors = shownChoices(mine, all);
  return (
    <div
      class={all ? 'drops drops--all' : 'drops'}
      ref={host}
      role='radiogroup'
      aria-label='Main color'
    >
      <label title='The color of the theme'>
        <input
          type='radio'
          name={name}
          value=''
          checked={!mine}
          onChange={() => pick('primary', '')}
        />
        <span class='sr'>
          <InBothSchemes
            light={`${light[1]}, the color of the theme`}
            dark={`${dark[1]}, the color of the theme`}
          />
        </span>
        <span class='drop' style={{ '--light': light[0], '--dark': dark[0] }} />
      </label>
      {colors.map(([color, label], index) => (
        <label key={all ? color : index} title={label}>
          <input
            type='radio'
            name={name}
            value={color}
            checked={mine === color}
            aria-label={label}
            onChange={() => pick('primary', color)}
          />
          <span class='drop' style={{ '--light': color, '--dark': color }} />
        </label>
      ))}
      {!all && (
        <label title='Another color'>
          <input
            type='color'
            value={shown('primary')}
            aria-label='Another color'
            onInput={(event) => pick('primary', event.currentTarget.value, true)}
            onChange={() => act.drop()}
          />
          <span class='drop drop--any' />
        </label>
      )}
    </div>
  );
}

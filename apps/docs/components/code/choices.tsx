import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import type { Choices } from '../../content/choices.ts';

/** The lists that add options to a command. `client/choices.ts` writes the options into it. */
export function CommandChoices({ choices: { starters, themes } }: { choices: Choices }): VNode {
  return (
    <div class='code-choices'>
      {starters && (
        <Choice name='from' label='Start from'>
          {[{ id: '', name: 'Empty project' }, ...starters]}
        </Choice>
      )}
      <Choice name='theme' label='Theme'>{themes}</Choice>
    </div>
  );
}

function Choice({ name, label, children }: {
  name: string;
  label: string;
  children: Choices['themes'] | NonNullable<Choices['starters']>;
}): VNode {
  return (
    <label>
      {label}
      <span>
        <select data-choice={name}>
          {children.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
        <Icon name='chevron-down' size={14} />
      </span>
    </label>
  );
}

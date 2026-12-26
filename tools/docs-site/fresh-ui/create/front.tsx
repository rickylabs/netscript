/** The front of the app window: the first choices of a theme, and the way to all of them. */
import type { VNode } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { underWords } from '../../../../apps/docs/landing/client/choice-mark.ts';
import {
  closeList,
  middleOf,
  nextTheme,
  openList,
  openWall,
  pick,
  prepare,
  reset,
  setAppScheme,
  setFull,
  shuffle,
  step,
  takeFonts,
  toTake,
} from './actions.ts';
import { loadAhead, loadNeighbor } from './ahead.ts';
import { InBothSchemes, MainColors } from './colors.tsx';
import { Slide, useMark } from './figures.tsx';
import { FRONT_PAIRS } from './facts.ts';
import { type GroupName, groupOf, GROUPS } from './groups.ts';
import { Icon, Lock } from './icons.tsx';
import { fontName, list, wall } from './load.ts';
import {
  act,
  appScheme,
  facts,
  FONT_PAIRS,
  hasOwnFonts,
  look,
  nameOfColor,
  own,
  pairNow,
  type PartName,
  type SettingName,
  show,
  shown,
  state,
  theme,
} from './state.ts';
import { capital } from './text.ts';

/** Room for the arrow behind the name. */
const NAME_ARROW = 32;

/** A long name gets smaller, so the arrow beside it keeps its place. */
function fitName(button: HTMLElement): void {
  button.style.fontSize = '';
  const size = parseFloat(getComputedStyle(button).fontSize);
  const room = button.parentElement!.clientWidth - NAME_ARROW;
  const { offsetWidth } = button.firstElementChild as HTMLElement;
  if (offsetWidth > room) {
    button.style.fontSize = `${Math.floor(size * room / offsetWidth)}px`;
  }
}

/** Both fonts when they fit, or the one of the titles. The longest name stands without its label. */
function fitFonts(name: HTMLElement, names: readonly string[]): void {
  const label = name.parentElement!;
  const fits = () => name.scrollWidth <= name.clientWidth;
  name.textContent = names.join(', ');
  label.toggleAttribute('data-tight', false);
  if (!fits()) name.textContent = names[0];
  if (!fits()) label.toggleAttribute('data-tight', true);
}

/** Shuffle keeps this value. */
const Kept = ({ name }: { name: PartName }): VNode | null =>
  state.locks.has(name) ? <Lock on /> : null;

interface LabelProps {
  readonly title: string;
  readonly group: GroupName;
  readonly row: SettingName | 'pair';
  readonly kept: PartName;
  readonly children: VNode;
}

/** The name and the value of a choice. A press opens it in the list. */
function Label({ title, group, row, kept, children }: LabelProps): VNode {
  return (
    <button
      type='button'
      class='choice__label'
      onPointerEnter={prepare(list)}
      onFocus={prepare(list)}
      onClick={() => void openList({ group, row, focus: 'row' })}
    >
      <span>{title}</span> <Kept name={kept} />
      {children}
    </button>
  );
}

/** Each Studio theme starts with this group, with its space. */
const STUDIO = 'Studio ';

function ThemeName(): VNode {
  const { label, name, group } = theme();
  const button = useRef<HTMLButtonElement>(null);
  /** The name on the first screen stands still. Each later one rises into its place. */
  const first = useRef<string | undefined>(name);
  if (first.current !== name) first.current = undefined;
  useEffect(() => {
    const fit = () => button.current && fitName(button.current);
    fit();
    void document.fonts.ready.then(fit);
    // A button beside the name takes some of its room.
    const sizes = new ResizeObserver(fit);
    sizes.observe(button.current!.parentElement!);
    return () => sizes.disconnect();
  }, [name]);
  const isStudio = name.startsWith(STUDIO);
  return (
    <div class='choice choice--theme'>
      <p class='choice__label'>
        <span>{group === 'studio' ? 'Studio' : 'Theme'}</span>
        <button
          type='button'
          class='mini'
          aria-label='Previous theme'
          onPointerEnter={() => loadNeighbor(-1)}
          onFocus={() => loadNeighbor(-1)}
          onClick={({ currentTarget }) => void nextTheme(-1, middleOf(currentTarget))}
        >
          <Icon name='left' size={18} />
        </button>
        <button
          type='button'
          class='mini'
          aria-label='Next theme'
          onPointerEnter={() => loadNeighbor(1)}
          onFocus={() => loadNeighbor(1)}
          onClick={({ currentTarget }) => void nextTheme(1, middleOf(currentTarget))}
        >
          <Icon name='right' size={18} />
        </button>
        {Object.keys(look().settings).length > 0 && (
          <button
            type='button'
            class='mini mini--word'
            title={`Back to ${label}, also for locked settings`}
            onClick={reset}
          >
            Reset
          </button>
        )}
      </p>
      <button
        type='button'
        class='name'
        ref={button}
        aria-label={`${label}. Show all themes`}
        aria-busy={state.behind}
        aria-haspopup='dialog'
        onPointerEnter={prepare(wall)}
        onFocus={prepare(wall)}
        onClick={() => void openWall()}
      >
        <span key={name} data-new={first.current === undefined || undefined}>
          {isStudio && <span class='name__group'>{STUDIO}</span>}
          {isStudio ? name.slice(STUDIO.length) : name}
        </span>
        <Icon name='down' size={24} />
      </button>
    </div>
  );
}

function ColorChoice(): VNode {
  const mine = own('primary');
  const { light, dark } = theme().color;
  return (
    <div class='choice choice--color'>
      <Label title='Color' group='color' row='primary' kept='primary'>
        <b>
          {mine ? nameOfColor(mine) ?? mine : <InBothSchemes light={light[1]} dark={dark[1]} />}
        </b>
      </Label>
      <MainColors name='front-primary' />
    </div>
  );
}

const widthOfLetters = {
  height: 3.5,
  current: 'label:has(:checked)',
  spot: ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) =>
    [x + 3, y + height - 3, x + width - 3, y + height - 3] as const,
};

/** Two letters in a font. The page has a small file with the letters of each name. */
function Letters({ font }: { font: string }): VNode {
  useEffect(() => void fontName(font), [font]);
  return <span style={{ fontFamily: `'Sample ${facts.fonts[font]}', var(--sans)` }}>Ag</span>;
}

/** A font that a pair has twice is named once. */
const namesOf = (heading: string, body: string): readonly string[] => [
  ...new Set([facts.fonts[heading], facts.fonts[body]]),
];

function TypeChoice(): VNode {
  const { fonts, id } = theme();
  const [heading, body] = [shown('heading')!, shown('body')!];
  const names = namesOf(heading, body);
  const now = pairNow();
  const hasOwn = hasOwnFonts();
  // Fonts from the list take the last place, so the current choice is always there.
  const isOther = hasOwn && !FRONT_PAIRS.includes(now);
  const value = useRef<HTMLElement>(null);
  const host = useMark(widthOfLetters, `${id} ${now} ${hasOwn} ${heading}`);
  useEffect(() => {
    const fit = () => value.current && fitFonts(value.current, names);
    fit();
    addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, [names.join()]);
  return (
    <div class='choice choice--type'>
      <Label title='Type' group='type' row='pair' kept='heading'>
        <b ref={value} key={names.join()}>{names.join(', ')}</b>
      </Label>
      <div class='letters' ref={host} role='radiogroup' aria-label='Pair of fonts'>
        <label title={`${facts.fonts[fonts.heading]}, the font of the theme`}>
          <input
            type='radio'
            name='front-pair'
            checked={!hasOwn}
            aria-label={`${facts.fonts[fonts.heading]}, the font of the theme`}
            onChange={() => takeFonts({})}
          />
          <Letters font={fonts.heading} />
        </label>
        {(isOther ? FRONT_PAIRS.slice(0, -1) : FRONT_PAIRS).map((index) => {
          const pair = FONT_PAIRS[index];
          return (
            <label key={index} title={facts.fonts[pair.heading!]}>
              <input
                type='radio'
                name='front-pair'
                checked={now === index}
                aria-label={namesOf(pair.heading!, pair.body!).join(' with ')}
                onChange={() => takeFonts(pair)}
              />
              <Letters font={pair.heading!} />
            </label>
          );
        })}
        {isOther && (
          <label key='own' title={names[0]}>
            <input type='radio' name='front-pair' checked aria-label={names.join(' with ')} />
            <Letters font={heading} />
          </label>
        )}
      </div>
    </div>
  );
}

function ShapeChoice({ name, title }: { name: 'corners' | 'density'; title: string }): VNode {
  const value = shown(name)!;
  return (
    <div class={`choice choice--${name}`}>
      <Label title={title} group='shape' row={name} kept={name}>
        <b>{capital(value)}</b>
      </Label>
      <Slide
        name={`front-${name}`}
        label={title}
        kind={name}
        value={value}
        onPick={(next, isDragged) => pick(name, next, isDragged)}
        onEnd={act.drop}
      />
    </div>
  );
}

/** How the app is shown: as wide as a phone, light or dark, and alone on the screen. */
export function ViewTools(): VNode {
  const isDark = appScheme() === 'dark';
  return (
    <>
      <button
        type='button'
        class='icon icon--phone'
        aria-pressed={state.narrow}
        aria-label='App on a phone'
        title='App on a phone'
        onClick={() => show({ narrow: !state.narrow })}
      >
        <Icon name='phone' />
      </button>
      <button
        type='button'
        class='icon icon--half'
        aria-pressed={isDark}
        aria-label='App in dark'
        title='App in light or dark (D)'
        onClick={({ currentTarget }) =>
          setAppScheme(isDark ? 'light' : 'dark', middleOf(currentTarget))}
      >
        <Icon name='half' />
      </button>
      <button
        type='button'
        class='icon icon--full'
        data-full-size
        aria-label='App in full size'
        title='App in full size'
        onClick={() => setFull(true)}
      >
        <Icon name='full' />
      </button>
    </>
  );
}

function Tools(): VNode {
  const { past, future } = state.history;
  return (
    <div class='choice choice--tools'>
      <div class='tools' data-redo={future.length > 0 || undefined}>
        <button
          type='button'
          class='icon'
          aria-label='Undo'
          title='Undo (Ctrl+Z)'
          aria-keyshortcuts='Control+Z Meta+Z'
          aria-disabled={!past.length}
          onClick={() => step('undo')}
        >
          <Icon name='undo' />
        </button>
        <button
          type='button'
          class='icon icon--redo'
          aria-label='Redo'
          title='Redo (Ctrl+Shift+Z)'
          aria-keyshortcuts='Control+Shift+Z Meta+Shift+Z'
          aria-disabled={!future.length}
          onClick={() => step('redo')}
        >
          <Icon name='redo' />
        </button>
        <button
          type='button'
          class='icon icon--shuffle'
          aria-label='Shuffle'
          title='Shuffle (R)'
          aria-keyshortcuts='R'
          onClick={({ currentTarget }) => void shuffle(middleOf(currentTarget))}
        >
          <Icon name='shuffle' />
        </button>
        <ViewTools />
      </div>
      <button
        type='button'
        class='all'
        aria-expanded={state.side}
        aria-controls='settings'
        onPointerEnter={prepare(list)}
        onFocus={prepare(list)}
        onClick={({ currentTarget }) => {
          if (state.side) return closeList();
          void openList({
            row: undefined,
            focus: currentTarget.matches(':focus-visible') ? 'find' : undefined,
          });
        }}
      >
        {state.side ? 'Close settings' : 'All settings'}
      </button>
      <a class='all all--use' href='#take' onClick={toTake}>Use it</a>
    </div>
  );
}

/** How many settings of a group have another value than the theme. */
const changesIn = (group: GroupName): number =>
  Object.keys(look().settings).filter((name) => groupOf(name) === group).length;

/** The groups of settings. A number stands beside the ones with a change. */
export function GroupButtons(
  { current, onPick }: { current?: GroupName; onPick(group: GroupName): void },
): VNode {
  return (
    <>
      {GROUPS.map(({ id, title }) => {
        const count = changesIn(id);
        return (
          <button
            key={id}
            type='button'
            aria-pressed={current === id}
            aria-label={count ? `${title}, ${count} changed` : title}
            onPointerEnter={prepare(list)}
            onClick={() => onPick(id)}
          >
            {title}
            {count > 0 && <i class='count'>{count}</i>}
          </button>
        );
      })}
    </>
  );
}

const lineUnderWord = { height: 3, spot: underWords(3, 6) };

/** On a phone the groups stand in the front, and each one opens its settings above it. */
function Words(): VNode {
  const current = state.side ? state.group : undefined;
  const host = useMark(lineUnderWord, current);
  return (
    <div class='front__words' ref={host} role='group' aria-label='Settings'>
      <GroupButtons
        current={current}
        onPick={(group) => {
          if (current === group) return closeList();
          void openList({ group, row: GROUPS.find(({ id }) => id === group)!.first });
        }}
      />
    </div>
  );
}

export function Front(): VNode {
  return (
    <div class='front' onPointerEnter={loadAhead} onFocusIn={loadAhead}>
      <div class='front__in'>
        <ThemeName />
        <ColorChoice />
        <TypeChoice />
        <ShapeChoice name='corners' title='Corners' />
        <ShapeChoice name='density' title='Density' />
        <Tools />
      </div>
      <Words />
      <span class='sr' role='status'>{state.said}</span>
    </div>
  );
}

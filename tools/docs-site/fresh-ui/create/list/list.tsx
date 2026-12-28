/** The list of all settings: a search, five groups, and the choices of the open row. */
import type { VNode } from 'preact';
import { Fragment } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { underWords } from '../../../../../apps/docs/landing/client/choice-mark.ts';
import { closeList, editInApp, pick, reset, takeFonts, toggleLock, travel } from '../actions.ts';
import { tellEditor } from '../app/frame.ts';
import { useMark } from '../figures.tsx';
import { GroupButtons, ViewTools } from '../front.tsx';
import { Icon, Lock } from '../icons.tsx';
import {
  appScheme,
  facts,
  FONT_PAIRS,
  hasOwnFonts,
  iconsNow,
  look,
  nameOfColor,
  outcome,
  own,
  pairNow,
  type PartName,
  type SettingName,
  show,
  shown,
  state,
  theme,
} from '../state.ts';
import { capital } from '../text.ts';
import { Choices } from './choices.tsx';
import { findRows, type Row, ROWS } from './rows.ts';

const FONT_ROWS = /^(?:heading|body|label-font|number-font)$/;
const FIRST_VISIT: Readonly<Record<string, string>> = {
  device: 'As the device',
  light: 'Light',
  dark: 'Dark',
};

const isOwn = (id: string): boolean => id === 'pair' ? hasOwnFonts() : !!own(id);

function contrastNow(): string {
  const pairs = outcome()?.pairs;
  const low = pairs?.filter(({ passed }) => !passed).length;
  if (low) return `${low} of ${pairs!.length} pairs too low`;
  return `${pairs?.length ?? theme().pairs} pairs pass`;
}

/** The value of a setting in words. A form that the theme decides has none. */
function valueOf({ id, inApp }: Row): string {
  const mine = own(id);
  switch (id) {
    case 'primary':
      return mine ? nameOfColor(mine) ?? mine : theme().color[appScheme()][1];
    case 'primary-dark':
      if (mine) return nameOfColor(mine) ?? mine;
      return own('primary') ? 'Follows' : theme().color.dark[1];
    case 'pair': {
      const { heading, body } = FONT_PAIRS[pairNow()] ?? {
        heading: shown('heading'),
        body: shown('body'),
      };
      return [...new Set([heading, body])].map((font) => facts.fonts[font!]).join(', ');
    }
    case 'scheme':
      return FIRST_VISIT[mine ?? 'device'];
    case 'icons':
      return capital(iconsNow());
    case 'contrast':
      return contrastNow();
  }
  if (inApp) return mine ? capital(mine) : '';
  const value = shown(id as SettingName);
  if (!value) return 'Theme';
  if (value.startsWith('hue-')) return `Hue ${value.slice('hue-'.length)}`;
  return facts.fonts[value] ?? capital(value);
}

/** Words of a row that change with the look, and the fonts that it can take. */
const moreWords = (row: Row): string =>
  valueOf(row) + (FONT_ROWS.test(row.id) ? ` ${Object.values(facts.fonts).join(' ')}` : '');

const point = (setting?: string): void => void tellEditor({ do: 'point', setting });

function openRow({ id, inApp }: Row): void {
  if (inApp) editInApp(id);
  else show({ row: state.row === id ? undefined : id });
}

interface LockProps {
  readonly name: PartName;
  readonly words: readonly [open: string, locked: string];
  readonly title: string;
  /** A screen reader can reach the button without its row, so its name has the row too. */
  readonly row?: string;
}

function LockButton({ name, words, title, row }: LockProps): VNode {
  const isLocked = state.locks.has(name);
  const word = words[isLocked ? 1 : 0];
  return (
    <button
      type='button'
      aria-label={row && `${word}: ${row}`}
      aria-pressed={isLocked}
      title={title}
      onClick={() => toggleLock(name)}
    >
      <Lock on={isLocked} />
      {word}
    </button>
  );
}

function RowFoot({ id, title }: Row): VNode | null {
  // Nothing in these two comes from the theme.
  if (id === 'contrast' || id === 'scheme') return null;
  const hasChange = isOwn(id);
  return (
    <div class='row__foot'>
      {id !== 'pair' && (
        <LockButton
          name={id as PartName}
          words={['Lock', 'Locked']}
          title='Shuffle keeps a locked setting'
          row={title}
        />
      )}
      <button
        type='button'
        aria-label={`Back to the theme: ${title}`}
        aria-disabled={!hasChange}
        onClick={() => {
          if (!hasChange) return;
          if (id === 'pair') takeFonts({});
          else pick(id, '');
        }}
      >
        <Icon name='undo' size={19} />Back to the theme
      </button>
    </div>
  );
}

function RowView({ row }: { row: Row }): VNode {
  const { id, title, inApp } = row;
  const isOpen = !inApp && state.row === id;
  return (
    <div
      class='row'
      data-open={isOpen || undefined}
      data-own={isOwn(id) || undefined}
      data-here={state.inApp === id || undefined}
    >
      <button
        type='button'
        class='row__head'
        data-row={id}
        aria-expanded={inApp ? undefined : isOpen}
        aria-haspopup={inApp ? 'dialog' : undefined}
        onPointerEnter={({ pointerType }) => pointerType === 'mouse' && point(id)}
        onFocus={() => point(id)}
        onBlur={() => point()}
        onClick={() => openRow(row)}
      >
        <span>{title}</span> <b>{valueOf(row)}</b>
        {state.locks.has(id as PartName) && <Lock on />}
      </button>
      {isOpen && (
        <div class='row__in'>
          <Choices name={id} label={title} />
          <RowFoot {...row} />
        </div>
      )}
    </div>
  );
}

const STOPS = '.list__find input, .list .row__head';

/** The arrows go through the rows. */
function walk(event: KeyboardEvent): void {
  const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  const now = event.target as HTMLElement;
  if (!by || !now.matches(STOPS)) return;
  event.preventDefault();
  const stops = [...document.querySelectorAll<HTMLElement>(STOPS)];
  stops[stops.indexOf(now) + by]?.focus();
}

const underGroup = { height: 3.5, spot: underWords(3.5, 5) };

export function List(): VNode {
  const text = state.find.trim();
  const found = text ? findRows(text, moreWords) : [];
  const rows = text ? found.flatMap((group) => group.rows) : ROWS[state.group];
  /** In a search, the first row of a group stands below its name. */
  const titles = new Map(found.map(({ title, rows: [first] }) => [first.id, title]));
  const groups = useMark(underGroup, `${state.group} ${!text}`);
  const body = useRef<HTMLDivElement>(null);
  const changes = Object.keys(look().settings).length;
  useLayoutEffect(() => body.current!.scrollTo({ top: 0 }), [state.group, text]);
  useEffect(() => {
    // An open row shows as much of its choices as there is room for.
    const row = body.current!.querySelector(`[data-row="${state.row}"]`)?.parentElement;
    if (!row) return;
    const [mine, room] = [row.getBoundingClientRect(), body.current!.getBoundingClientRect()];
    if (mine.bottom <= room.bottom && mine.top >= room.top) return;
    body.current!.scrollBy({ top: mine.top - room.top - 4, behavior: travel() });
  }, [state.row]);
  return (
    <div class='list' role='region' aria-label='All settings' onKeyDown={walk}>
      <div class='list__find'>
        <label class='find'>
          <Icon name='search' size={19} />
          <input
            type='search'
            aria-label='Find a setting'
            placeholder='Find a setting'
            value={state.find}
            onInput={(event) => show({ find: event.currentTarget.value, row: undefined })}
            onKeyDown={({ key }) => {
              if (key === 'Enter' && text && rows[0]) openRow(rows[0]);
            }}
          />
        </label>
        <span class='sr' role='status'>
          {text && (rows.length === 1 ? '1 setting found' : `${rows.length} settings found`)}
        </span>
        <span class='list__view'>
          <ViewTools />
        </span>
        <button type='button' class='icon' aria-label='Close the settings' onClick={closeList}>
          <Icon name='close' />
        </button>
      </div>
      <div class='list__groups' ref={groups} role='group' aria-label='Groups' hidden={!!text}>
        <GroupButtons
          current={state.group}
          onPick={(group) => show({ group, row: undefined })}
        />
      </div>
      <div
        class='list__rows'
        ref={body}
        onScroll={({ currentTarget }) =>
          currentTarget.toggleAttribute('data-before', currentTarget.scrollTop > 6)}
        onPointerLeave={() => point()}
      >
        {!rows.length && <p class='list__none'>No setting has this name.</p>}
        {rows.map((row) => (
          <Fragment key={row.id}>
            {titles.has(row.id) && <p class='list__title'>{titles.get(row.id)}</p>}
            <RowView row={row} />
          </Fragment>
        ))}
      </div>
      <div class='list__foot'>
        <LockButton
          name='theme'
          words={['Lock theme', 'Theme locked']}
          title='Shuffle keeps the theme'
        />
        {changes > 0 && (
          <button type='button' onClick={reset}>
            Reset {changes === 1 ? '1 change' : `${changes} changes`}
          </button>
        )}
      </div>
    </div>
  );
}

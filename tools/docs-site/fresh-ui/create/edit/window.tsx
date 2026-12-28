/** The window with the choices of a part. It stands beside the part, and an arm connects the two. */
import { render, type VNode } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { underWords } from '../../../../../apps/docs/landing/client/choice-mark.ts';
import { calm } from '../../../../../apps/docs/landing/client/motion.ts';
import { loadStylesheet } from '../../preview-stylesheet.ts';
import type { ChartSettings } from '../../../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import { FORM_NAMES } from '../../../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import type { Tool } from '../app/messages.ts';
import { useMark } from '../figures.tsx';
import { Icon, Lock } from '../icons.tsx';
import type { PartName } from '../state.ts';
import { boxAround, putAround } from './marks.ts';
import type { Opened } from './mode.ts';
import { fitsBeside, isTall, placeAt, scrollFor, type Side, sideFor } from './place.ts';
import type { Target, View } from './place.ts';
import { prepareSamples, roomOf, Sample } from './samples.tsx';
import { familyOf, isFont, tabOf, valueNow, valuesOf, wordOf } from './values.ts';

/** What a visitor can do in the window. */
export interface Actions {
  pick(name: string, value: string): void;
  /** Show another setting of the same part. */
  open(setting: string): void;
  lock(name: string): void;
  showAll(name: string): void;
  close(): void;
}

/** What the samples need to look like the app. */
interface Shown extends Tool {
  readonly charts?: ChartSettings;
}

export { prepareSamples };

let host: HTMLElement | undefined;

export function drawWindow(
  layer: HTMLElement,
  opened: Opened | undefined,
  tool: Shown,
  actions: Actions,
): void {
  if (!host) {
    if (!opened) return;
    host = document.createElement('div');
    layer.append(host);
  }
  render(opened ? <Chooser key={opened.id} {...{ opened, tool, actions }} /> : null, host);
}

/** The width of the app at the last choice of a side. In another width another side can be better. */
let placedAt = 0;

/** The whole window is in sight, and its part at least in a piece. */
export function isInPlace(): boolean {
  const [win, part] = ['.tb-win', '.tb-edge'].map((name) =>
    host!.querySelector(name)!.getBoundingClientRect()
  );
  if (placedAt !== innerWidth || part.bottom <= 0) return false;
  if (isNarrow.matches) return part.top < win.top;
  return win.left >= 0 && win.right <= root.clientWidth && win.top >= 0 &&
    win.bottom <= innerHeight && part.top < innerHeight;
}

const root = document.documentElement;
/** The stylesheet of the editor has the same limit. */
const isNarrow = matchMedia('(width < 600px)');
/** The frame reaches out of its box by its own width. */
const FRAME = 5;
/** The bar at the top stays in its place while the app scrolls below it. */
const BAR = '.ns-dashboard__topbar';

function viewOf(element: Element): View {
  const holder = element.closest(`${BAR}, .ns-dashboard__sidebar`);
  const bar = holder ? undefined : document.querySelector(BAR)?.getBoundingClientRect();
  return {
    width: root.clientWidth,
    height: innerHeight,
    head: bar ? Math.max(8, bar.bottom + 6) : 8,
    isNarrow: isNarrow.matches,
    isFixed: !!holder && /fixed|sticky/.test(getComputedStyle(holder).position),
  };
}

interface ChooserProps {
  readonly opened: Opened;
  readonly tool: Shown;
  readonly actions: Actions;
}

/** Place the window after each drawing, so it goes with its part. */
function usePlace({ element, keys, place }: Opened) {
  const win = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const arm = useRef<SVGPathElement>(null);
  const side = useRef<Side | undefined>(undefined);
  useLayoutEffect(() => {
    side.current = undefined;
    delete win.current!.dataset.fit;
  }, [place]);
  useLayoutEffect(() => {
    const box = boxAround(element, FRAME);
    const view = viewOf(element);
    const part: Target = {
      left: box.x - scrollX,
      top: box.y - scrollY,
      width: box.width,
      height: box.height,
      radius: box.radius,
    };
    const { dataset, style } = win.current!;
    const size = () => ({ width: win.current!.offsetWidth, height: win.current!.offsetHeight });
    // The app got narrow or wide, and the window takes the place for it.
    if ((side.current === 'dock') !== view.isNarrow) {
      side.current = undefined;
      delete dataset.fit;
    }
    const isFirst = !side.current;
    // Beside a tall part the window gets narrow. Without the room for that, its choices stand in one row.
    if (isFirst && !view.isNarrow && isTall(part, size(), view)) {
      if (!fitsBeside(part, size(), view)) dataset.fit = 'narrow';
      if (!fitsBeside(part, size(), view) || part.height > view.height * .95) dataset.fit = 'row';
    }
    side.current ??= sideFor(part, size(), view);
    dataset.side = side.current;
    const { x, y, arm: outline } = placeAt(side.current, part, size(), view);
    style.transform = `translate(${x + scrollX}px, ${y + scrollY}px)`;
    putAround(frame.current!, box);
    // The frame of a tall part ends below the bar.
    const covered = view.head - part.top - FRAME;
    frame.current!.style.clipPath = view.head > 8 && covered > 3
      ? `inset(${covered}px -4px -4px)`
      : '';
    arm.current!.setAttribute('d', outline);
    arm.current!.setAttribute('transform', `translate(${scrollX} ${scrollY})`);
    if (!isFirst) return;
    placedAt = innerWidth;
    const by = scrollFor(side.current, part, size(), view, y);
    if (by) scrollBy({ top: by, behavior: keys || calm.matches ? 'instant' : 'smooth' });
  });
  return { win, frame, arm };
}

const COLUMN_WIDTHS: Readonly<Record<number, number>> = { 3: 480, 4: 600, 5: 660, 6: 720, 7: 780 };
/** Tabs of a part with this many settings need a wide window. */
const MANY = 5;
const WIDE = 710;

function columnsFor(count: number, fonts: boolean): number {
  if (fonts) return 3;
  if (count <= 6) return Math.max(3, count);
  return Math.min(7, Math.ceil(count / 2));
}

function Chooser({ opened, tool, actions }: ChooserProps): VNode {
  const { part, setting, keys } = opened;
  const { win, frame, arm } = usePlace(opened);
  const values = valuesOf(setting);
  const fonts = isFont(setting);
  const columns = columnsFor(values.length, fonts);
  const isLocked = tool.locks.includes(setting as PartName);
  const width = Math.max(
    part.settings.length >= MANY ? WIDE : 0,
    COLUMN_WIDTHS[columns] + (fonts ? 120 : 0),
  );
  return (
    <>
      <div class='tb-edge' ref={frame} />
      <svg class='tb-arm' aria-hidden='true'>
        <path ref={arm} />
      </svg>
      <div
        class='tb-win'
        ref={win}
        role='dialog'
        aria-label={`${part.title}: ${tabOf(setting)}`}
        style={{ '--columns': columns, '--count': values.length, '--w': `${width}px` }}
        data-setting={setting}
        data-tabs={part.settings.length > 2 || undefined}
        data-many={part.settings.length >= MANY || undefined}
        data-keys={keys || undefined}
        onKeyDown={(event) => event.key === 'Tab' && stay(event, win.current!)}
      >
        <div class='tb-in'>
          <div class='tb-band'>
            <strong>{part.title}</strong>
            {part.settings.length > 1 && <Tabs {...{ opened, actions }} />}
            <button
              type='button'
              class='tb-icon tb-lock'
              aria-pressed={isLocked}
              aria-label={`Lock ${part.title}: ${tabOf(setting)}`}
              title='Shuffle keeps a locked setting'
              onClick={() => actions.lock(setting)}
            >
              <Lock on={isLocked} />
            </button>
            <button type='button' class='tb-icon' aria-label='Close' onClick={actions.close}>
              <Icon name='close' />
            </button>
          </div>
          <Grid key={setting} {...{ opened, tool, actions }} />
        </div>
      </div>
    </>
  );
}

/** Tab stays in the window. Escape closes it. */
function stay(event: KeyboardEvent, win: HTMLElement): void {
  const radio = win.querySelector<HTMLElement>(CHECKED) ?? win.querySelector(RADIO)!;
  const stops = [...win.querySelectorAll<HTMLElement>('.tb-band button'), radio as HTMLElement];
  stops.push(...win.querySelectorAll<HTMLElement>('.tb-more'));
  const next = stops.indexOf(document.activeElement as HTMLElement) + (event.shiftKey ? -1 : 1);
  event.preventDefault();
  stops[(next + stops.length) % stops.length].focus();
}

const RADIO = '.tb-grid > label > input';
const CHECKED = `${RADIO}:checked`;

const underTab = { height: 3, spot: underWords(3, 7) };

function Tabs(
  { opened: { part, setting }, actions }: Pick<ChooserProps, 'opened' | 'actions'>,
): VNode {
  const tabs = useMark(underTab, setting);
  return (
    <div class='tb-tabs' ref={tabs}>
      {part.settings.map((name) => (
        <button
          key={name}
          type='button'
          aria-pressed={name === setting}
          onClick={() => actions.open(name)}
        >
          {tabOf(name)}
        </button>
      ))}
    </div>
  );
}

const underWord = {
  height: 3.5,
  current: 'label:has(> input:checked) > .tb-word',
  spot: underWords(3.5, 0),
};

/** The fonts of the theme at the place of each setting. */
const THEME_FONTS: Readonly<Record<string, string>> = {
  heading: 'var(--ns-font-heading, var(--ns-font-sans))',
  'number-font': 'var(--ns-font-number, var(--ns-font-sans))',
  'label-font': 'var(--ns-font-label, var(--ns-font-sans))',
};

function Grid({ opened: { part, setting }, tool, actions }: ChooserProps): VNode {
  const fonts = isFont(setting);
  const now = valueNow(setting, (tool.settings as Readonly<Record<string, string>>)[setting]);
  // The list of settings has more fonts. One from there stands here from its first use on.
  const others = useRef<string[]>([]);
  const [first, ...rest] = valuesOf(setting);
  if (![first, ...others.current, ...rest].includes(now)) others.current.push(now);
  const values = [first, ...others.current, ...rest];
  const { preset, scheme } = root.dataset;
  const settings = JSON.stringify(tool.settings);
  const grid = useMark(underWord, `${now} ${preset}`);

  useLayoutEffect(() => {
    const checked = grid.current!.querySelector<HTMLElement>('label:has(> input:checked)')!;
    // Only the row moves. `scrollIntoView` would also stop the app on its way to the part.
    checked.querySelector('input')!.focus({ preventScroll: true });
    grid.current!.scrollLeft = checked.offsetLeft -
      (grid.current!.clientWidth - checked.offsetWidth) / 2;
  }, []);
  useEffect(() => {
    if (!fonts) return;
    for (const id of values) if (id) void loadStylesheet(`create/names/${id}.css`).catch(() => {});
  }, [values.length]);
  useFit(grid, [preset, scheme, settings, tool.charts]);
  useSideways(grid);

  // The samples are real components, so they are drawn again only when they change.
  const choices = useMemo(() =>
    values.map((value) => {
      const word = wordOf(setting, value);
      return (
        <label key={value}>
          <input
            type='radio'
            name={`tb-${setting}`}
            value={value}
            checked={now === value}
            aria-label={word}
            onChange={() => actions.pick(setting, value)}
          />
          {!fonts && (
            <span class='tb-cell' aria-hidden='true' inert>
              <span style={{ width: roomOf(setting) }}>
                <Sample
                  name={setting}
                  value={value}
                  settings={tool.settings}
                  charts={tool.charts}
                />
              </span>
            </span>
          )}
          <span
            class='tb-word'
            style={fonts
              ? {
                fontFamily: value
                  ? `'Sample ${familyOf(value)}', var(--tb-sans)`
                  : THEME_FONTS[setting],
              }
              : undefined}
          >
            {word}
          </span>
        </label>
      );
    }), [now, preset, scheme, settings, tool.charts]);
  // Keep the other forms in a sample, such as the buttons inside a dialog.
  const forms: Record<string, string | undefined> = {};
  for (const name of FORM_NAMES) {
    if (name !== setting) forms['data-form-' + name] = tool.settings[name];
  }
  return (
    <div
      {...forms}
      class='tb-grid'
      ref={grid}
      role='radiogroup'
      aria-label={`${part.title}, ${tabOf(setting).toLowerCase()}`}
      data-font={fonts || undefined}
    >
      {choices}
      {fonts && (
        <button type='button' class='tb-more' onClick={() => actions.showAll(setting)}>
          All fonts
        </button>
      )}
    </div>
  );
}

type GridRef = ReturnType<typeof useMark>;

/** Each sample takes the size of its cell. A chart and a font can get their size a moment later. */
function useFit(grid: GridRef, look: readonly unknown[]): void {
  useLayoutEffect(() => {
    const fit = (): void => {
      for (const cell of grid.current?.querySelectorAll<HTMLElement>('.tb-cell') ?? []) {
        const sample = cell.firstElementChild as HTMLElement;
        sample.style.scale = `${
          Math.min(
            1,
            (cell.clientWidth - 24) / sample.offsetWidth,
            (cell.clientHeight - 4) / sample.offsetHeight,
          )
        }`;
      }
    };
    fit();
    const watch = new ResizeObserver(fit);
    for (const sample of grid.current!.querySelectorAll('.tb-cell > span')) watch.observe(sample);
    return () => watch.disconnect();
  }, [...look]);
}

/** A mouse wheel moves a single row to the side, and the ends of a row that goes on are soft. */
function useSideways(grid: GridRef): void {
  useEffect(() => {
    const row = grid.current!;
    const isRow = (): boolean =>
      row.scrollWidth > row.clientWidth && row.scrollHeight <= row.clientHeight + 1;
    const turn = (event: WheelEvent): void => {
      if (!isRow() || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      row.scrollLeft += event.deltaY;
    };
    const soften = (): void => {
      row.toggleAttribute('data-before', row.scrollLeft > 4);
      row.toggleAttribute(
        'data-after',
        row.scrollLeft < row.scrollWidth - row.clientWidth - 4,
      );
    };
    const watch = new ResizeObserver(soften);
    watch.observe(row);
    row.addEventListener('wheel', turn, { passive: false });
    row.addEventListener('scroll', soften, { passive: true });
    return () => {
      watch.disconnect();
      row.removeEventListener('wheel', turn);
      row.removeEventListener('scroll', soften);
    };
  }, []);
}

/** The choices of one setting, below its row in the list. */
import type { ComponentChildren, VNode } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { underWords } from '../../../../../apps/docs/landing/client/choice-mark.ts';
import {
  FONT_CATALOG,
  type FontKind,
  TEXT_FONT_IDS,
} from '../../../../../packages/fresh-ui/src/tokens/theme/font-catalog.ts';
import {
  THEME_AREA_SURFACES,
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_DENSITY_PRESETS,
  THEME_ERROR_PALETTES,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_INITIAL_SCHEMES,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
  THEME_TINT_LEVELS,
} from '../../../../../packages/fresh-ui/src/tokens/theme/theme-contract.ts';
import type { ColorPair } from '../../brand.ts';
import { pick, takeFonts, tellFailure } from '../actions.ts';
import { MainColors } from '../colors.tsx';
import { Figure, type FigureKind, useMark } from '../figures.tsx';
import { engine, fontNames, settingFacts } from '../load.ts';
import {
  act,
  appScheme,
  facts,
  FONT_PAIRS,
  hasOwnFonts,
  look,
  outcome,
  own,
  pairNow,
  type SettingName,
  shown,
  state,
  theme,
} from '../state.ts';
import { capital } from '../text.ts';
import { Area, BorderCard, GraySteps, Ground, LineCard, ShadowCard } from './pictures.tsx';

const underWord = {
  height: 3.5,
  current: 'label:has(:checked) .word',
  spot: underWords(3.5, 0),
};

interface ValuesProps {
  readonly name: SettingName;
  readonly label: string;
  readonly values: readonly string[];
  readonly value: string;
  /** A picture of a value. Without one, the values stand in a line. */
  readonly draw?: (value: string) => VNode;
  readonly columns?: number;
  readonly names?: Readonly<Record<string, string>>;
}

/** Values as one radio group. */
function Values({ name, label, values, value, draw, columns = 3, names = {} }: ValuesProps): VNode {
  const host = useMark(underWord, `${look().theme} ${value}`);
  return (
    <div
      class={draw ? 'values values--drawn' : 'values'}
      ref={host}
      role='radiogroup'
      aria-label={label}
      style={draw && { '--columns': columns }}
      data-dense={columns > 4 || undefined}
    >
      {values.map((id, index) => {
        const word = names[id] ?? capital(id);
        return (
          <label key={id}>
            <input
              type='radio'
              name={`list-${name}`}
              value={id}
              checked={id === value}
              aria-label={`${word}, ${index + 1} of ${values.length}`}
              onChange={() => pick(name, id)}
            />
            {draw?.(id)}
            <span class='word'>{word}</span>
          </label>
        );
      })}
    </div>
  );
}

interface AnyColorProps {
  readonly name: 'primary' | 'primary-dark';
  readonly label: string;
  /** What an empty field means. Without it, the field has the current color. */
  readonly empty?: string;
}

/** A field that takes every CSS color, and the color picker of the system. */
function AnyColor({ name, label, empty }: AnyColorProps): VNode {
  const [problem, setProblem] = useState('');
  const mine = own(name);
  const hex = shown(name) ?? theme().color.dark[0];
  const take = async (text: string): Promise<void> => {
    setProblem('');
    if (!text) return pick(name, '');
    const module = await engine.get().catch(() => undefined);
    if (!module) return tellFailure('The colors did not load.', () => void take(text));
    try {
      pick(name, module.readColor(text));
    } catch (error) {
      setProblem((error as Error).message);
    }
  };
  return (
    <div class='any-color'>
      <label class='any-color__drop' style={{ '--light': hex, '--dark': hex }}>
        <input
          type='color'
          value={hex}
          aria-label={`${label}, from the color picker`}
          onInput={(event) => pick(name, event.currentTarget.value, true)}
          onChange={() => act.drop()}
        />
      </label>
      <input
        // Another color writes its value into the field again.
        key={`${hex} ${mine}`}
        class='any-color__text'
        aria-label={`${label}, any CSS color`}
        aria-describedby={problem ? `${name}-problem` : undefined}
        aria-invalid={!!problem}
        defaultValue={mine ?? (empty ? '' : hex)}
        placeholder={empty ?? 'Any CSS color'}
        maxLength={128}
        autocomplete='off'
        spellcheck={false}
        onChange={(event) => void take(event.currentTarget.value.trim())}
      />
      {problem && <p class='problem' id={`${name}-problem`} role='alert'>{problem}</p>}
    </div>
  );
}

/** What the theme function changed for enough contrast, and a color that looks like an error. */
function ColorNotes({ name }: { name: 'primary' | 'primary-dark' }): VNode | null {
  const result = own(name) ? outcome() : undefined;
  if (!result) return null;
  const isDark = name === 'primary-dark';
  const { parts, similarErrors, errorWarning, suggestedErrors } = result;
  const changed = parts[isDark ? 'dark' : appScheme()].filter(({ adjusted }) => adjusted);
  const useErrors = ({ currentTarget }: { currentTarget: HTMLElement }): void => {
    // The button goes away, so the focus stays with the color.
    currentTarget.closest('.row__in')!.querySelector<HTMLElement>('.any-color__text')!.focus();
    pick('errors', suggestedErrors!);
  };
  return (
    <>
      {changed.length > 0 && (
        <p class='note'>
          {changed.map(({ label, color }) => (
            <span key={label}>
              <i style={{ background: color }} />
              {label}
            </span>
          ))} {changed.length > 1 ? 'have' : 'has'} the closest shade with enough contrast.
        </p>
      )}
      {errorWarning && (!isDark || similarErrors!.includes('dark')) && (
        <p class='note'>
          {errorWarning} {suggestedErrors && (
            <button type='button' class='text' onClick={useErrors}>
              Use {suggestedErrors} for errors
            </button>
          )}
        </p>
      )}
    </>
  );
}

function Gray(): VNode {
  const { grays, hues } = settingFacts.now!.surfaces;
  const value = shown('gray')!;
  const hue = value.startsWith('hue-') ? value.slice('hue-'.length) : grays[value]?.hue ?? 0;
  return (
    <>
      <Values
        name='gray'
        label='Gray'
        values={THEME_GRAY_NAMES}
        value={value}
        draw={(id) => <GraySteps steps={grays[id].steps} />}
      />
      <label class='hue'>
        <span>Own hue</span>
        <input
          type='range'
          min='0'
          max='359'
          value={hue}
          aria-valuetext={`${hue}°`}
          style={{ '--hues': `linear-gradient(90deg, ${hues})` }}
          onInput={(event) => pick('gray', `hue-${event.currentTarget.value}`, true)}
          onChange={() => act.drop()}
        />
      </label>
    </>
  );
}

const KIND_TITLES: Readonly<Record<FontKind, string>> = {
  sans: 'Sans',
  serif: 'Serif',
  display: 'Display',
  mono: 'Mono',
};
const KINDS: readonly FontKind[] = ['sans', 'serif', 'display', 'mono'];
/** Numbers in a table read best with a monospaced font. */
const NUMBER_KINDS: readonly FontKind[] = ['mono', 'sans', 'serif', 'display'];

/** The name of a font in the font itself. */
const Name = ({ id }: { id: string }): VNode => (
  <span class='word' style={{ fontFamily: `'Sample ${facts.fonts[id]}', var(--sans)` }}>
    {facts.fonts[id]}
  </span>
);

/** Without the file of the names, they have the font of the page. */
const useFontNames = (): void => useEffect(() => void fontNames().catch(() => {}), []);

function Fonts({ name, label }: { name: SettingName; label: string }): VNode {
  useFontNames();
  const value = shown(name)!;
  const host = useMark(underWord, value);
  const fonts = FONT_CATALOG.filter(({ id }) => name !== 'body' || TEXT_FONT_IDS.includes(id));
  return (
    <div class='fonts' ref={host} role='radiogroup' aria-label={label}>
      {(name === 'number-font' ? NUMBER_KINDS : KINDS).map((kind) => {
        const some = fonts.filter((font) => font.kind === kind);
        return some.length > 0 && (
          <div key={kind}>
            <p>{KIND_TITLES[kind]}</p>
            {some.map(({ id, family }) => (
              <label key={id}>
                <input
                  type='radio'
                  name={`list-${name}`}
                  value={id}
                  checked={id === value}
                  aria-label={family}
                  onChange={() => pick(name, id)}
                />
                <Name id={id} />
              </label>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Pairs(): VNode {
  useFontNames();
  const now = pairNow();
  const hasOwn = hasOwnFonts();
  const host = useMark(underWord, `${look().theme} ${now} ${hasOwn}`);
  const { fonts } = theme();
  const pairs = [{ heading: fonts.heading, body: fonts.body }, ...FONT_PAIRS];
  return (
    <div class='fonts fonts--pairs' ref={host} role='radiogroup' aria-label='Pair of fonts'>
      {pairs.map(({ heading, body }, index) => {
        const isTheme = index === 0;
        const [title, text] = [facts.fonts[heading!], facts.fonts[body!]];
        return (
          <label key={index}>
            <input
              type='radio'
              name='list-pair'
              checked={isTheme ? !hasOwn : now === index - 1}
              aria-label={`${title} with ${text}`}
              onChange={() => takeFonts(isTheme ? {} : FONT_PAIRS[index - 1])}
            />
            <Name id={heading!} />
            <small>
              {isTheme
                ? 'Fonts of the theme'
                : heading === body
                ? 'For titles and text'
                : `with ${text}`}
            </small>
          </label>
        );
      })}
    </div>
  );
}

const FEW_PAIRS = 6;

/** Every text, line and mark on its background, the one closest to its limit first. */
function Contrast(): VNode {
  const [showsAll, showAll] = useState(false);
  const [pairs, setPairs] = useState<readonly ColorPair[]>();
  const scheme = appScheme();
  const { settled } = state;
  const measure = async (isOpen: () => boolean): Promise<void> => {
    try {
      const { brandTheme, colorPairs } = await engine.get();
      const result = settled.outcome ?? await brandTheme(settled.look.theme, {});
      if (isOpen()) setPairs(colorPairs(result.pairs, scheme));
    } catch {
      if (isOpen()) tellFailure('The contrast did not load.', () => void measure(isOpen));
    }
  };
  useEffect(() => {
    let isOpen = true;
    void measure(() => isOpen);
    return () => {
      isOpen = false;
    };
  }, [settled, scheme]);
  return (
    <div class='pairs'>
      <p>
        The builder checks each text, line and mark on its background in light and dark. A color
        without enough contrast gets the closest shade that has it. Press a pair to see its tokens.
      </p>
      {pairs && (
        <>
          <p class='pairs__title'>Closest to the limit in {scheme}</p>
          <ul>
            {pairs.slice(0, showsAll ? undefined : FEW_PAIRS).map((pair) => (
              <li key={`${pair.pair} ${pair.area}`} data-low={!pair.passed || undefined}>
                <details>
                  <summary>
                    <i style={{ background: pair.background, color: pair.foreground }}>Ag</i>
                    <span>{capital(engine.now!.pairName(pair))}</span>
                    <b>
                      {engine.now!.ratioText(pair.ratio)}{' '}
                      <small>needs {engine.now!.ratioText(pair.minimum)}</small>
                    </b>
                  </summary>
                  {[pair, ...pair.others].map((one) => {
                    const tokens = engine.now!.pairTokens(one);
                    return <code key={tokens}>{tokens}</code>;
                  })}
                </details>
              </li>
            ))}
          </ul>
          {!showsAll && pairs.length > FEW_PAIRS && (
            <button
              type='button'
              class='text'
              onClick={() => showAll(true)}
            >
              Show all {pairs.length}
            </button>
          )}
        </>
      )}
    </div>
  );
}

const figure = (kind: FigureKind) => (value: string): VNode => (
  <Figure kind={kind} value={value} size={40} />
);
const OF_THEME = { '': 'Theme' };

/** The control of a setting. */
function Control({ name, label }: { name: string; label: string }): VNode | null {
  const { surfaces, shapes, colors: allColors } = settingFacts.now!;
  const scheme = appScheme();
  const colors = allColors[theme().id][scheme];
  switch (name) {
    case 'primary':
      return (
        <>
          <MainColors name='list-primary' all />
          <AnyColor name={name} label={label} />
          <ColorNotes name={name} />
        </>
      );
    case 'primary-dark':
      return (
        <>
          <AnyColor
            name={name}
            label={label}
            empty={own('primary') ? 'Follows the main color' : 'Color of the theme'}
          />
          <ColorNotes name={name} />
        </>
      );
    case 'gray':
      return <Gray />;
    case 'contrast':
      return <Contrast />;
    case 'pair':
      return <Pairs />;
    case 'heading':
    case 'body':
    case 'label-font':
    case 'number-font':
      return <Fonts name={name} label={label} />;
    case 'tint':
      return <Values name={name} label={label} values={THEME_TINT_LEVELS} value={shown(name)!} />;
    case 'scheme':
      return (
        <Values
          name={name}
          label='What a new visitor sees'
          values={THEME_INITIAL_SCHEMES}
          names={{ device: 'As the device' }}
          value={own(name) ?? 'device'}
        />
      );
    case 'ground':
      return (
        <Values
          name={name}
          label={label}
          values={THEME_GROUND_PRESETS}
          value={shown(name)!}
          draw={(id) => <Ground colors={surfaces.grounds[id][scheme]} />}
        />
      );
    case 'sidebar':
    case 'topbar':
      return (
        <Values
          name={name}
          label={label}
          values={['', ...THEME_AREA_SURFACES]}
          names={OF_THEME}
          value={own(name) ?? ''}
          draw={(id) => (
            <Area
              value={id}
              isTop={name === 'topbar'}
              scheme={scheme}
              colors={colors}
              primary={own('primary') && shown(scheme === 'dark' ? 'primary-dark' : 'primary')}
            />
          )}
        />
      );
    case 'errors':
      return (
        <Values
          name={name}
          label={label}
          values={['', ...THEME_ERROR_PALETTES]}
          names={OF_THEME}
          value={own(name) ?? ''}
          columns={4}
          draw={(id) => {
            const color = id
              ? colors.errors[THEME_ERROR_PALETTES.findIndex((e) => e === id)]
              : colors.error;
            return <span class='dot' style={{ background: color }} />;
          }}
        />
      );
    case 'corners':
    case 'card-corners':
    case 'button-corners':
    case 'field-corners':
      return (
        <Values
          name={name}
          label={label}
          values={THEME_CORNER_PRESETS}
          value={shown(name)!}
          columns={5}
          draw={figure('corners')}
        />
      );
    case 'density':
      return (
        <Values
          name={name}
          label={label}
          values={THEME_DENSITY_PRESETS}
          value={shown(name)!}
          draw={figure('density')}
        />
      );
    case 'shadows':
      return (
        <Values
          name={name}
          label={label}
          values={THEME_SHADOW_PRESETS}
          value={shown(name)!}
          draw={(id) => <ShadowCard value={id} shapes={shapes} />}
        />
      );
    case 'borders':
      return (
        <Values
          name={name}
          label={label}
          values={THEME_BORDER_PRESETS}
          value={shown(name)!}
          draw={(id) => <BorderCard value={id} shapes={shapes} />}
        />
      );
    case 'lines':
      return (
        <Values
          name={name}
          label={label}
          values={THEME_LINE_PRESETS}
          value={shown(name)!}
          draw={(id) => <LineCard value={id} shapes={shapes} />}
        />
      );
  }
  return null;
}

const AREA_NOTE =
  'Page follows light and dark. Light and Dark stay as they are. Brand gets darker in dark.';
/** What a setting does, where its picture does not say it. */
const NOTES: Readonly<Record<string, ComponentChildren>> = {
  gray: 'The page, cards, lines and text take this gray. The contrast stays high enough.',
  errors: 'For error messages, wrong fields and delete buttons.',
  sidebar: AREA_NOTE,
  topbar: AREA_NOTE,
  scheme: 'What a new visitor sees first. “As the device” follows the system.',
};

function noteOf(name: string): ComponentChildren {
  if (name === 'tint' && shown('gray') === 'neutral') {
    return 'This gray has no color, so a tint does not show. Choose another gray first.';
  }
  return NOTES[name];
}

export function Choices({ name, label }: { name: string; label: string }): VNode {
  const note = noteOf(name);
  return (
    <>
      {name === 'pair' && <p class='note'>A pair replaces the four fonts below.</p>}
      <Control name={name} label={label} />
      {note && <p class='note'>{note}</p>}
    </>
  );
}

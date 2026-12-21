import { fromPreview } from './preview-message.ts';
import type {
  ThemeSettingName,
  ThemeSettings,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import type { BrandOutcome } from './brand.ts';
import { narrowLayout } from './builder-narrow.ts';
import { settingsPanel } from './builder-panel.ts';
import {
  changeSetting,
  INITIAL_VALUES,
  type Look,
  type PartName,
  record,
  redo,
  sameLook,
  type ShownValue,
  startHistory,
  switchTheme,
  undo,
  withFonts,
  withSetting,
} from './builder-state.ts';
import { DEFAULT_ICON_LIBRARY, DEFAULT_PRESET, DEFAULT_SCREEN, DEFAULT_STYLE } from './catalog.ts';
import {
  FONT_SETTINGS,
  fontInUse,
  type FontSettingName,
  type FontSettings,
  sameFonts,
} from './font-choices.ts';
import { CORNER_SETTINGS, SHAPE_SETTINGS } from './shape-choices.ts';

const SURFACES = ['gray', 'tint', 'ground'] as const;
const AREAS = ['sidebar', 'topbar'] as const;
/** Settings with one radio button for each value. */
const BASE_VALUES = [
  ...SURFACES,
  ...AREAS,
  'errors',
  'scheme',
  ...FONT_SETTINGS,
  ...SHAPE_SETTINGS,
] as const;
const CORNERS: ReadonlySet<string> = new Set(CORNER_SETTINGS);
const FROM_THEME = 'Theme default';
/**
 * The theme builder. Every theme, its code and its values live in the static page, so a visit and
 * the link of a theme need no catalog request. Only a code with own settings loads the codec.
 */
async function builder(root: HTMLElement, frame: HTMLIFrameElement): Promise<void> {
  const q = <T extends Element>(selector: string): T => root.querySelector<T>(selector)!;
  const all = <T extends HTMLElement>(selector: string): T[] => [
    ...root.querySelectorAll<T>(selector),
  ];
  const radio = (name: string, value: string): HTMLInputElement | null =>
    root.querySelector(`input[name="${name}"][value="${CSS.escape(value)}"]`);
  const text = (selector: string, value: string): void => {
    for (const node of all(selector)) node.textContent = value;
  };
  const VALUE_WORDS: Record<string, Record<string, string>> = JSON.parse(root.dataset.words!);
  const FONT_PAIRS = all<HTMLInputElement>('input[name="pair"]').map(
    (input) => JSON.parse(input.dataset.fonts!) as FontSettings,
  );
  const forms = all('[data-group="components"] [data-setting]').map(
    (row) => row.dataset.setting as ThemeSettingName,
  );
  const OWN_VALUES = [...BASE_VALUES, ...forms];
  const themes = all<HTMLInputElement>('input[name="theme"]');
  const card = (id: string): HTMLInputElement => themes.find((input) => input.value === id)!;
  const code = q<HTMLTextAreaElement>('[data-preset-code]');
  const codeField = q<HTMLInputElement>('#ns-preset-import');
  const status = q<HTMLElement>('[data-builder-status]');
  const full = q<HTMLAnchorElement>('[data-full-page]');
  const pairs = q<HTMLDetailsElement>('[data-pairs]');
  const pairsBody = q<HTMLElement>('[data-pairs-body]');
  const panel = settingsPanel(root);
  const previewUrl = new URL(frame.src, location.href);
  const start: Look = { theme: DEFAULT_PRESET, settings: {} };
  let history = startHistory(start);
  const locks = new Set<PartName>();
  let screen = DEFAULT_SCREEN;
  let part: string | undefined;
  /** The page still starts, or a code is being opened. */
  let waiting = true;
  let use = 'new';
  let explicitScheme: 'light' | 'dark' | undefined;
  const device = matchMedia('(prefers-color-scheme: dark)');
  const scheme = (): 'light' | 'dark' => {
    const { scheme: first } = history.look.settings;
    return explicitScheme ??
      (first === 'light' || first === 'dark' ? first : device.matches ? 'dark' : 'light');
  };
  /** A message stays until the next change, and at most some seconds. */
  let hiding: ReturnType<typeof setTimeout> | undefined;
  const say = (message: string, time = 8_000, link?: HTMLAnchorElement): void => {
    clearTimeout(hiding);
    status.textContent = message;
    if (link) status.append(' ', link.cloneNode(true));
    // A link in the message stays while the reader uses it.
    const hide = (): void => {
      if (status.matches(':hover, :focus-within')) hiding = setTimeout(hide, 1_000);
      else say('');
    };
    if (message) hiding = setTimeout(hide, time);
  };
  const fail = (error: unknown): void =>
    say(error instanceof Error ? error.message : String(error));
  const showCodeError = (message: string): void => {
    codeField.setAttribute('aria-invalid', String(!!message));
    q('[data-import-message]').textContent = message;
  };
  /** The color that a theme has for a setting. */
  const themeColor = (theme: string, name: 'primary' | 'primary-dark'): string =>
    card(theme).dataset[name === 'primary' ? 'primary' : 'primaryDark']!;
  const iconsOf = (look: Look): string => look.settings.icons ?? DEFAULT_ICON_LIBRARY;
  /** The settings that change the stylesheet: all but the icons and the start mode. */
  const styleOf = (
    { settings: { icons: _icons, scheme: _scheme, ...style } }: Look,
  ): ThemeSettings => style;
  const iconLabel = (id: string): string => radio('icons', id)?.dataset.label ?? id;

  let jsonLink: ((code: string) => string) | undefined;
  let previewFragment = '';
  const leaveJson = (): void => {
    jsonLink = undefined;
    previewFragment = '';
  };
  const read = async (input: string | File): Promise<Look> => {
    const known = themes.find((entry) => entry.dataset.code === input);
    if (known) {
      leaveJson();
      return { theme: known.value, settings: {} };
    }
    const module = await import('./preset.ts');
    const { theme, settings, complete, json } = await module.readChoice(
      input,
      themes.map(({ value }) => value),
    );
    if (json) jsonLink = module.previewHash;
    else leaveJson();
    if (complete) return { theme, settings };
    const look = switchTheme(history.look, theme, locks, shown);
    return settings.icons && !locks.has('icons')
      ? withSetting(look, 'icons', settings.icons)
      : look;
  };
  /** A code that cannot be read stays in its field, with the reason below it. */
  const reject = (input: string, error: unknown): void => {
    panel.showCodeField(true);
    codeField.value = input;
    showCodeError((error as Error).message);
  };

  let renders = 0;
  let colorPanel: typeof import('./brand-panel.ts') | undefined;
  /** The last checked colors. The same colors on the same theme need no second check. */
  let checked: { readonly key: string; readonly outcome: BrandOutcome } | undefined;
  const keyOf = (look: Look): string => JSON.stringify([look.theme, styleOf(look)]);
  /** The value of a theme for a setting without its own one. */
  const ofTheme = (
    theme: string,
    name: ThemeSettingName,
  ): string => card(theme).getAttribute(`data-${name}`)!;
  /** What a setting shows now. Without an own value, some have none that another theme could take. */
  const shown: ShownValue = (name) => {
    const { look } = history;
    if (name === 'icons' || name === 'scheme' || name === 'errors') return undefined;
    if (name === 'sidebar' || name === 'topbar' || forms.includes(name)) {
      return look.settings[name];
    }
    if (name === 'tint' && look.settings.gray) return look.settings.tint ?? INITIAL_VALUES.tint;
    if (FONT_SETTINGS.includes(name as FontSettingName)) {
      return fontInUse(
        name as FontSettingName,
        look.settings,
        (font) => ofTheme(look.theme, font),
      );
    }
    if (name !== 'primary' && name !== 'primary-dark') {
      const corners = CORNERS.has(name) ? look.settings.corners : undefined;
      return look.settings[name] ?? corners ?? ofTheme(look.theme, name);
    }
    const outcome = checked?.key === keyOf(look) ? checked.outcome : undefined;
    const color = outcome?.[name === 'primary' ? 'light' : 'dark'];
    // Only the check knows which shade of an own color dark mode takes.
    if (!color && name === 'primary-dark' && look.settings.primary) return undefined;
    return color ?? look.settings.primary ?? themeColor(look.theme, name);
  };

  const COLORS = ['primary', 'primary-dark'] as const;
  const colorField = (name: typeof COLORS[number]): HTMLInputElement =>
    q(`[data-color-field="${name}"]`);
  const quickColor = q<HTMLInputElement>('#ns-quick-color');
  const pickers = (name: typeof COLORS[number]) =>
    all<HTMLInputElement>(
      `[data-color-picker="${name}"]${name === 'primary' ? ', [data-quick-picker]' : ''}`,
    );
  /** Text that is not a color stays in its field with the reason, until the next change. */
  const showMistake = (name: typeof COLORS[number], message: string): void => {
    if (name === 'primary') {
      quickColor.setAttribute('aria-invalid', String(!!message));
      q('#ns-quick-error').textContent = message;
    }
    colorField(name).setAttribute('aria-invalid', String(!!message));
    q(`[data-color-message="${name}"]`).textContent = message;
  };
  const showFields = (): void => {
    quickColor.value = history.look.settings.primary ?? '';
    for (const name of COLORS) {
      colorField(name).value = history.look.settings[name] ?? '';
      showMistake(name, '');
    }
  };
  const loadColors = async () => colorPanel ??= await import('./brand-panel.ts');

  /** The site build checks unedited themes. An edit or an open report has live results. */
  const showCheck = (theme: string, unavailable: boolean): void => {
    const results = checked?.outcome.pairs;
    const total = results?.length ?? Number(card(theme).dataset.checkedPairs);
    const failed = results?.filter((pair) => !pair.passed).length ?? 0;
    pairs.dataset.state = unavailable ? 'unavailable' : !total ? '' : failed ? 'error' : 'passed';
    const contrast = q<HTMLElement>('[data-quick-contrast]');
    contrast.dataset.state = pairs.dataset.state;
    contrast.textContent = unavailable
      ? 'Contrast unavailable'
      : !total
      ? 'Check contrast'
      : `${total - failed} of ${total} contrast pairs pass`;
    text(
      '[data-pairs-title]',
      unavailable
        ? 'The contrast could not be checked'
        : !total
        ? 'Check the contrast'
        : failed
        ? `${failed} of ${total} checked color pairs have too little contrast`
        : `All ${total} checked color pairs have enough contrast`,
    );
  };

  /** Apply the settings to the selected theme. Their module loads with the first own value. */
  const checkStyle = async (
    id: number,
    look: Look,
  ): Promise<{ css: string; settings: ThemeSettings }> => {
    const { theme } = look;
    const style = styleOf(look);
    let own: ThemeSettings = {};
    let css = '';
    let failed = false;
    try {
      if (Object.keys(style).length || pairs.open || checked) {
        const key = keyOf(look);
        if (checked?.key !== key) {
          const outcome = await (await loadColors())
            .showColors(root, theme, style, () => id === renders);
          if (id === renders) checked = { key, outcome };
          ({ css, settings: own } = outcome);
        } else ({ css, settings: own } = checked.outcome);
      }
    } catch {
      // The theme still applies. The code keeps the settings, so a reload can check them.
      failed = true;
      own = style;
    }
    if (id === renders) {
      if (failed) {
        checked = undefined;
        pairsBody.replaceChildren(pairs.dataset.failed!);
      } else if (pairs.open && checked) {
        colorPanel!.showPairs(pairsBody, checked.outcome, scheme());
      }
      const outcome = failed ? undefined : checked?.outcome;
      showCheck(theme, failed);
      for (
        const [name, value] of [['primary', outcome?.light], [
          'primary-dark',
          outcome?.dark,
        ]] as const
      ) {
        // A chip shows the color that buttons really have, also when it is the one of the theme.
        const color = value ?? themeColor(theme, name);
        for (const chip of all(`[data-color-chip="${name}"]`)) {
          chip.style.setProperty('--chip', color);
        }
        for (const picker of pickers(name)) picker.value = color;
        if (name === 'primary') {
          quickColor.placeholder = q<HTMLInputElement>('[data-quick-picker]').value;
        }
      }
      const { error, errorDark } = card(theme).dataset;
      const [own, ofCard] = scheme() === 'dark'
        ? [outcome?.darkError, errorDark]
        : [outcome?.lightError, error];
      const errorColor = own ?? ofCard!;
      q<HTMLElement>('[data-error-chip]').style.setProperty('--chip', errorColor);
      root.style.setProperty('--error-choice', errorColor);
    }
    return { css, settings: own };
  };

  const stateOf = (look: Look) => ({
    theme: look.theme,
    scheme: scheme(),
    icons: iconsOf(look),
    component: screen,
    ...(screen === 'components' && part ? { form: part } : {}),
  });
  /** The last complete state. A preview that gets ready during a check receives this one. */
  let settled:
    | ReturnType<typeof stateOf> & {
      settings: ThemeSettings;
      brandCss: string;
      fontIds?: readonly string[];
    }
    | undefined;
  const post = (): void => {
    if (!settled) return;
    frame.contentWindow?.postMessage(
      { type: 'ns-builder-state', state: settled },
      location.origin,
    );
  };

  /** The value that the row of a setting shows. */
  const current = (name: string): string => q(`[data-current="${name}"]`).textContent!;

  const hue = q<HTMLInputElement>('[data-gray-hue]');
  const showHue = (): void => {
    q('[data-hue-value]').textContent = `${hue.value}°`;
    root.style.setProperty('--gray-hue', hue.value);
  };
  /** Mark the choice of a setting, and name it on its row. */
  const showOwn = (look: Look, name: ThemeSettingName): void => {
    const value = look.settings[name] ?? INITIAL_VALUES[name];
    for (const input of all<HTMLInputElement>(`input[name="${name}"]`)) {
      input.checked = input.value === value;
    }
    const label = value && radio(name, value)?.dataset.label;
    text(`[data-current="${name}"]`, label ?? value?.replace('hue-', 'Hue ') ?? FROM_THEME);
  };
  /** The names of the chosen fonts, the one of the headings first. */
  const ownFonts = ({ settings }: Look): string =>
    [...new Set((['heading', ...FONT_SETTINGS] as const).flatMap((name) => settings[name] ?? []))]
      .map((id) => radio('heading', id)!.dataset.label).join(', ');
  /** The fonts, each row in its font, and the pair that has the same ones. */
  const showFonts = (look: Look): void => {
    for (const name of FONT_SETTINGS) {
      showOwn(look, name);
      q<HTMLElement>(`[data-font-chip="${name}"]`).dataset.font = shown(name);
      text(`[data-theme-font="${name}"]`, radio(name, ofTheme(look.theme, name))!.dataset.label!);
    }
    const pair = FONT_PAIRS.findIndex((fonts) => sameFonts(fonts, look.settings));
    for (const input of all<HTMLInputElement>('input[name="pair"]')) {
      input.checked = input.value === String(pair);
    }
    text(
      '[data-current="pair"]',
      pair >= 0
        ? radio('pair', String(pair))!.dataset.label!
        : ownFonts(look)
        ? 'Custom combination'
        : FROM_THEME,
    );
  };
  /** The choices of the gray, its tint and the page. The slider follows the gray that shows. */
  const showSurfaces = (look: Look): void => {
    for (const name of SURFACES) showOwn(look, name);
    const gray = shown('gray')!;
    const named = radio('gray', gray)?.dataset;
    const chroma = named?.chroma ?? hue.dataset.chroma!;
    // Neutral has no hue, so the slider stays where it is.
    if (chroma !== '0') hue.value = named?.hue ?? gray.slice('hue-'.length);
    showHue();
    root.style.setProperty('--gray-chroma', chroma);
    root.dataset.tint = look.settings.tint ?? INITIAL_VALUES.tint;
    for (const option of all('[data-dark]')) {
      option.title = option.dataset[scheme()]!;
    }
    const page = radio('ground', shown('ground')!)!.parentElement!;
    q<HTMLElement>('[data-page-chip]').style.cssText =
      page.querySelector<HTMLElement>('.ns-ground')!.style.cssText;
    const hint = q<HTMLElement>('[data-page-hint]');
    hint.textContent = look.settings.ground ? `${page.title}.` : hint.dataset.pageHint!;
    q('[data-gray-own]').toggleAttribute('data-chosen', !named && !!look.settings.gray);
    q<HTMLElement>('[data-no-tint]').hidden = chroma !== '0';
  };
  /** The shape settings. The picture in a row is the one of the value that shows. */
  const showShape = (look: Look): void => {
    root.dataset.density = shown('density');
    const parts = CORNER_SETTINGS.filter((name) => name !== 'corners' && look.settings[name]);
    const link = q<HTMLAnchorElement>('[data-quick-parts]');
    link.hidden = !parts.length;
    link.textContent = parts.length === 1
      ? '1 corner override'
      : `${parts.length} corner overrides`;
    for (const name of SHAPE_SETTINGS) {
      showOwn(look, name);
      const picture = radio(name, shown(name)!)!.nextElementSibling!;
      for (const chip of all(`[data-shape-chip="${name}"]`)) {
        chip.replaceChildren(picture.cloneNode(true));
      }
      if (look.settings.corners && CORNERS.has(name) && !look.settings[name]) {
        text(`[data-current="${name}"]`, 'Same as Corners');
      }
    }
  };
  /** The sidebar, the top bar, the error color and the start mode. The pictures have the theme's colors. */
  const showAreas = (look: Look): void => {
    for (const name of [...AREAS, 'errors', 'scheme'] as const) showOwn(look, name);
    const colors = card(look.theme).parentElement!.querySelector<HTMLElement>('.ns-thumb')!.style;
    for (const part of all('[data-area-colors], [data-area-chip]')) {
      part.style.cssText = colors.cssText;
    }
    for (const name of AREAS) {
      q<HTMLElement>(`[data-area-chip][data-area="${name}"]`).dataset.value = look.settings[name] ??
        'theme';
    }
  };

  /** Show which settings differ from the theme, in their rows and in the header of their group. */
  const showChanges = (look: Look): void => {
    for (const button of all('[data-back]')) {
      const changed = button.dataset.back! in look.settings;
      button.hidden = !changed;
      button.closest('[data-setting]')!.toggleAttribute('data-changed', changed);
    }
    for (const group of all('[data-group]')) {
      const count = (selector: string, word: string): string => {
        const { length } = group.querySelectorAll(selector);
        return length ? `${length} ${word}` : '';
      };
      text(
        `[data-group-count="${group.dataset.group}"]`,
        // A group with one setting shows its value already.
        [
          group.querySelectorAll('[data-setting]').length > 1
            ? count('[data-changed]', 'changed')
            : '',
          count('[data-lock][aria-pressed="true"]', 'locked'),
        ]
          .filter(Boolean).join(', '),
      );
    }
    const { primary, 'primary-dark': dark } = look.settings;
    /** The own values of a group in words. */
    const inWords = (group: keyof typeof VALUE_WORDS): string[] =>
      Object.entries(VALUE_WORDS[group]).flatMap(([name, word]) => {
        const value = look.settings[name as ThemeSettingName];
        return value ? [radio(name, value)?.dataset.header ?? `${current(name)} ${word}`] : [];
      });
    text('[data-group-values="theme"]', card(look.theme).dataset.label!);
    const picture = card(look.theme).parentElement!.querySelector('.ns-thumb')!.cloneNode(true);
    q('.ns-theme-link > .ns-thumb').replaceWith(picture);
    text(
      '[data-group-values="color"]',
      [
        primary ? current('primary') : dark ? `Dark mode ${dark}` : '',
        ...inWords('color'),
        look.settings.scheme ? `Start mode: ${current('scheme')}` : '',
      ].filter(Boolean).join(', ') || FROM_THEME,
    );
    text('[data-group-values="shape"]', inWords('shape').join(', ') || FROM_THEME);
    text('[data-group-values="fonts"]', ownFonts(look) || FROM_THEME);
    text('[data-group-values="icons"]', iconLabel(iconsOf(look)));
    const off = (selector: string, disabled: boolean): void => {
      for (const button of all(selector)) button.setAttribute('aria-disabled', String(disabled));
    };
    off('[data-undo]', !history.past.length);
    off('[data-redo]', !history.future.length);
    const mistake = COLORS.some((name) => colorField(name).ariaInvalid === 'true');
    off('[data-reset]', !jsonLink && sameLook(look, start) && !locks.size && !mistake);
  };

  /** The last history whose look has a code. */
  let written = history;
  const sync = async (): Promise<void> => {
    const id = ++renders;
    const color = await checkStyle(id, history.look);
    if (id !== renders) return;
    const { look } = history;
    const icons = iconsOf(look);
    const custom = icons !== DEFAULT_ICON_LIBRARY;
    let own: { readonly code: string; readonly config: string } | undefined;
    const extra = { ...(look.settings.scheme ? { scheme: look.settings.scheme } : {}) };
    if (custom || Object.keys({ ...color.settings, ...extra }).length) {
      const module = await import('./preset.ts').catch(() => undefined);
      if (id !== renders) return;
      if (!module) {
        // Without its code, the command would belong to another look than the preview.
        history = written;
        showFields();
        await sync();
        throw new Error(status.dataset.noCode);
      }
      own = module.writeChoice(look.theme, { ...color.settings, ...extra, icons });
    }
    written = history;
    const selected = card(look.theme);
    const data = selected.dataset;
    selected.checked = true;
    panel.nameTheme(selected);
    const { primary, 'primary-dark': dark } = look.settings;
    text('[data-current="primary"]', color.settings.primary ?? primary ?? FROM_THEME);
    text(
      '[data-current="primary-dark"]',
      color.settings['primary-dark'] ?? dark ?? (primary ? 'From brand color' : FROM_THEME),
    );
    for (const input of all<HTMLInputElement>('input[name="primary"]')) {
      input.checked = input.value === color.settings.primary;
    }
    showSurfaces(look);
    showAreas(look);
    if (checked) colorPanel!.showSamples(root, checked.outcome, scheme());
    showFonts(look);
    showShape(look);
    for (const name of forms) showOwn(look, name);
    q<HTMLSelectElement>('[data-choices="corners"]').value = look.settings.corners ?? '';
    showChoice('icons', icons);
    showChoice('screen', screen);
    showChoice('mode', scheme());
    root.dataset.scheme = scheme();
    showChanges(look);
    const state = stateOf(look);
    const settings = color.settings;
    settled = { ...state, settings, brandCss: color.css, fontIds: checked?.outcome.fontIds };
    post();
    const url = new URL(previewUrl);
    for (const [key, value] of Object.entries({ ...state, ...settings })) {
      url.searchParams.set(key, value);
    }
    full.href = url.href;
    text('[data-written-preset]', `"preset": "${look.theme}"`);
    text('[data-written-skill]', `fresh-ui-theme-${look.theme}`);
    const provider = `<IconProvider iconSet={ICON_SETS.${icons}}>`;
    text(
      '[data-preset-command="icons"]',
      `import { ICON_SETS, IconProvider } from '@netscript/fresh-ui/primitives';\n\n${provider}\n  …\n</IconProvider>`,
    );
    text('[data-written-icons]', iconLabel(icons));
    for (const step of all('[data-icon-step]')) step.hidden = !custom;
    text(
      '[data-agent-icons]',
      custom
        ? `\n\nThen open apps/my-app-web/routes/_layout.tsx and wrap its content in ${provider}. ` +
          'Import IconProvider and ICON_SETS from @netscript/fresh-ui/primitives.'
        : '',
    );
    const value = own?.code ?? data.code!;
    text('[data-written-config]', `"style": "${data.style ?? DEFAULT_STYLE}"${own?.config ?? ''}`);
    code.value = value;
    text('[data-written-code]', value);
    const share = new URL(location.href);
    if (jsonLink) {
      share.searchParams.delete('preset');
      previewFragment = jsonLink(value);
      share.hash = previewFragment;
    } else {
      previewFragment = '';
      if (share.hash.startsWith('#theme=')) share.hash = '';
      share.searchParams.set('preset', value);
    }
    globalThis.history.replaceState(null, '', share);
  };
  const update = (): void => {
    sync().catch(fail);
  };

  /** Read the result out once, when it is there and half a second passed without a change. */
  let reading: ReturnType<typeof setTimeout> | undefined;
  const updateAndRead = async (): Promise<void> => {
    clearTimeout(reading);
    showFields();
    const id = renders + 1;
    await sync();
    if (id !== renders) return;
    if (
      pairs.dataset.state === 'unavailable' && COLORS.some((name) => history.look.settings[name])
    ) {
      say(status.dataset.noColor!);
    }
    reading = setTimeout(() => {
      text(
        '[data-builder-result]',
        `${card(history.look.theme).dataset.label}. Brand color: ${
          current('primary')
        }. In dark mode: ${current('primary-dark')}. ${
          OWN_VALUES.filter((name) => history.look.settings[name]).map((name) =>
            `${q<HTMLElement>(`[data-lock="${name}"]`).dataset.title}: ${current(name)}. `
          ).join('')
        }${checked?.outcome.errorWarning ?? ''} Icons: ${iconLabel(iconsOf(history.look))}${
          iconsOf(history.look) === DEFAULT_ICON_LIBRARY ? '' : ', with one more step in your app'
        }.`,
      );
    }, 500);
  };
  const apply = (look: Look, dragged?: ThemeSettingName): void => {
    history = record(history, look, dragged);
    updateAndRead().catch(fail);
  };
  const step = (move: typeof undo): void => {
    endSlide();
    const next = move(history);
    if (next.look === history.look) return;
    say('');
    history = next;
    updateAndRead().catch(fail);
  };
  const change = (name: ThemeSettingName, value: string): Look =>
    changeSetting(history.look, name, value, locks, shown);
  const takeTheme = (theme: string): void => apply(switchTheme(history.look, theme, locks, shown));
  const takeShuffle = (): void => {
    const current = history;
    import('./builder-shuffle.ts').then(({ shuffledLook }) => {
      if (current !== history) return;
      const look = shuffledLook(history.look, locks, shown, themes.map(({ value }) => value));
      say(look === history.look ? 'Shuffle found nothing to change with these locks.' : '');
      apply(look);
    }).catch(fail);
  };
  const showLocks = (): void => {
    for (const button of all('[data-lock]')) {
      button.setAttribute('aria-pressed', String(locks.has(button.dataset.lock as PartName)));
    }
  };
  /** The lists of choices show the same choice as the radio buttons that they stand for. */
  const showChoice = (name: string, value: string): void => {
    radio(name, value)!.checked = true;
    for (const list of all<HTMLSelectElement>(`[data-choices="${name}"]`)) list.value = value;
  };
  const takeScheme = (next: 'light' | 'dark'): void => {
    explicitScheme = next;
    update();
  };

  const takeUse = (next: string): void => {
    use = next;
    root.dataset.use = next;
    showChoice('use', next);
    text('[data-copy-what]', next === 'agent' ? ' prompt' : ' command');
  };
  for (const list of all<HTMLSelectElement>('[data-choices]')) {
    list.addEventListener('change', () => {
      if (list.dataset.choices === 'corners' && !list.value) return apply(change('corners', ''));
      const input = radio(list.dataset.choices!, list.value)!;
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  const query = location.hash.startsWith('#theme=')
    ? location.hash
    : new URL(location.href).searchParams.get('preset');
  if (query) {
    await read(query).then((look) => history = startHistory(look))
      .catch((error) => reject(query, error));
  }

  // Take the preview to the relevant example without taking focus from the choices.
  q('[data-group="components"]').addEventListener('toggle', (event) => {
    const row = event.target as HTMLDetailsElement;
    if (!row.open && part && (!row.dataset.pick || part === row.dataset.pick)) {
      part = undefined;
      update();
    } else if (row.open && row.dataset.pick && !root.hasAttribute('data-finding')) {
      part = row.dataset.pick;
      screen = 'components';
      update();
    }
  }, true);
  root.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.type !== 'radio') return;
    const { name, value } = input;
    say('');
    if (name === 'theme') takeTheme(value);
    else if (name === 'pair') apply(withFonts(history.look, FONT_PAIRS[Number(value)]));
    else if (['primary', ...OWN_VALUES, 'icons'].includes(name)) {
      // The preview shows the mode that a new visitor sees.
      if (name === 'scheme') explicitScheme = undefined;
      if (forms.includes(name as ThemeSettingName)) {
        part = name;
        screen = 'components';
      }
      apply(change(name as ThemeSettingName, value));
    } else if (name === 'screen') {
      part = undefined;
      screen = value;
      update();
    } else if (name === 'mode') takeScheme(value as 'light' | 'dark');
    else if (name === 'width') root.dataset.width = value;
    else if (name === 'use') takeUse(value);
  });
  addEventListener('message', (event) => {
    if (fromPreview(event, frame, 'ns-preview-ready')) post();
    if (fromPreview(event, frame, 'ns-preview-form') && part === event.data.name) {
      import('./form-samples.ts').then((m) => m.samples(root, frame, part));
    }
    if (fromPreview(event, frame, 'ns-preview-failed')) {
      say('A part of the preview did not load. Check your connection and try again.');
    }
    if (fromPreview(event, frame, 'ns-preview-screen') && radio('screen', event.data.screen)) {
      screen = event.data.screen;
      update();
    }
  });
  device.addEventListener('change', () => {
    if (!explicitScheme && !history.look.settings.scheme) update();
  });

  /** Reading another way to write a color loads the color module. The last entry of a field counts. */
  const entries = { primary: 0, 'primary-dark': 0 };
  const enterColor = async (name: typeof COLORS[number]): Promise<void> => {
    const entry = ++entries[name];
    const typed = colorField(name).value.trim();
    let color = typed.toLowerCase();
    if (typed && !/^#[\da-f]{6}$/.test(color)) {
      const module = await loadColors().catch(() => undefined);
      if (entry !== entries[name]) return;
      try {
        if (!module) throw new Error(pairs.dataset.failed);
        color = module.readColor(typed);
      } catch (error) {
        showMistake(name, (error as Error).message);
        return showChanges(history.look);
      }
    }
    apply(change(name, color));
  };
  const enterQuickColor = (): void => {
    colorField('primary').value = quickColor.value;
    enterColor('primary').catch(fail);
  };
  quickColor.addEventListener('change', enterQuickColor);
  quickColor.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') enterQuickColor();
  });
  for (const name of COLORS) {
    for (const picker of pickers(name)) {
      picker.addEventListener('input', () => apply(change(name, picker.value), name));
      picker.addEventListener('change', () => apply(change(name, picker.value)));
    }
    colorField(name).addEventListener('change', () => {
      if (name === 'primary') quickColor.value = colorField(name).value;
      enterColor(name).catch(fail);
    });
  }
  // The check of all colors takes a moment, so the look follows when the slider stands still. All
  // moves from one press, of the pointer or of a key, are one step.
  let sliding:
    | { readonly value: string; readonly timer: ReturnType<typeof setTimeout> }
    | undefined;
  const takeHue = (): void => {
    if (!sliding) return;
    const { value, timer } = sliding;
    clearTimeout(timer);
    sliding = undefined;
    apply(change('gray', value), 'gray');
  };
  const endSlide = (): void => {
    takeHue();
    if (history.dragged === 'gray') history = record(history, history.look);
  };
  hue.addEventListener('input', () => {
    showHue();
    clearTimeout(sliding?.timer);
    sliding = { value: `hue-${hue.value}`, timer: setTimeout(takeHue, 120) };
  });
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'keyup', 'blur']) {
    hue.addEventListener(type, endSlide);
  }
  // Any other action comes after the last move of the slider, also within that moment.
  for (const type of ['click', 'change', 'input', 'keydown']) {
    root.addEventListener(type, (event) => event.target !== hue && endSlide(), true);
  }
  q('[data-quick-contrast]').addEventListener('click', () => {
    panel.showGroup('color');
    pairs.open = true;
    pairs.querySelector('summary')!.focus();
    pairs.scrollIntoView({ block: 'center' });
  });
  pairs.addEventListener('toggle', () => pairs.open && update());
  // The list shows each font by its name, so the samples load when the reader opens it.
  q('[data-group="fonts"]').addEventListener('toggle', () => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('../../fonts/catalog/names.css', import.meta.url).href;
    document.head.append(link);
  }, { once: true });
  const onClick = (selector: string, action: (button: HTMLElement) => void): void => {
    for (const button of all(selector)) {
      button.addEventListener('click', () => button.ariaDisabled !== 'true' && action(button));
    }
  };
  onClick('[data-back]', (button) => {
    apply(change(button.dataset.back as ThemeSettingName, ''));
    // The button goes away, so the focus moves to the row that it belongs to, or to its choice.
    button.closest('[data-setting]')!.querySelector<HTMLElement>('summary, input:checked')!.focus();
  });
  onClick('[data-lock]', (button) => {
    const name = button.dataset.lock as PartName;
    const locked = !locks.delete(name);
    if (locked) locks.add(name);
    showLocks();
    showChanges(history.look);
    const { title } = button.dataset;
    say(
      !locked
        ? ''
        : name === 'theme'
        ? 'Theme locked. Shuffle keeps it.'
        : `${title} locked. Shuffle and another theme keep this value.`,
      3_000,
    );
  });
  onClick('[data-use-errors]', (button) => {
    const errors = checked?.outcome.suggestedErrors;
    if (!errors) return;
    apply(change('errors', errors));
    colorField(button.dataset.useErrors === 'primary-dark' ? 'primary-dark' : 'primary').focus();
  });
  onClick('[data-shuffle]', takeShuffle);
  onClick('[data-undo]', () => step(undo));
  onClick('[data-redo]', () => step(redo));
  onClick('[data-reset]', () => {
    leaveJson();
    say('');
    locks.clear();
    showLocks();
    apply(start);
  });
  root.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement;
    const typing = target.matches(
      'textarea, select, input:not([type="radio"], [type="color"], [type="range"])',
    );
    if (typing || waiting || event.altKey || event.defaultPrevented) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (key !== 'z') return;
      step(event.shiftKey ? redo : undo);
    } else if (key === 'r') takeShuffle();
    else if (key === 'd') takeScheme(scheme() === 'dark' ? 'light' : 'dark');
    else return;
    event.preventDefault();
  });
  // Enter in the color field applies the color; the panel has nothing to submit.
  q('[data-builder-controls]').addEventListener('submit', (event) => event.preventDefault());

  const lockAll = (locked: boolean): void => {
    waiting = locked;
    for (const control of all<HTMLButtonElement>('[data-builder-lock]')) {
      control.disabled = locked;
    }
  };
  const open = async (input: string | File, fromLink = false): Promise<void> => {
    // A code can need a module. A choice made while it loads would be lost.
    lockAll(true);
    try {
      history = record(history, await read(input));
    } catch (error) {
      return reject(typeof input === 'string' ? input : codeField.value, error);
    } finally {
      lockAll(false);
    }
    const id = renders + 1;
    await updateAndRead();
    // A change that the reader made in the meantime has its own message.
    if (id !== renders) return;
    showCodeError('');
    // Navigation already announces the new settings. Keep the preview clear of the import notice.
    if (fromLink && pairs.dataset.state !== 'unavailable') return say('');
    say(
      (jsonLink ? 'Theme opened.' : 'Theme code opened.') +
        (pairs.dataset.state === 'unavailable' ? ` ${status.dataset.noColor}` : ''),
    );
  };
  let opening = Promise.resolve();
  const file = q<HTMLInputElement>('[data-theme-file]');
  onClick('[data-open-file]', () => file.click());
  file.addEventListener('change', () => {
    const selected = file.files?.[0];
    file.value = '';
    if (selected) opening = opening.then(() => open(selected)).catch(fail);
  });
  onClick('[data-download-theme]', () => {
    const value = q('[data-written-code]').textContent!;
    import('./preset.ts').then(({ downloadTheme }) => downloadTheme(value)).catch(fail);
  });
  globalThis.addEventListener('hashchange', () => {
    const hash = location.hash;
    if (hash.startsWith('#theme=')) {
      opening = opening.then(() => open(hash, true)).catch(fail);
    } else if (previewFragment && /^#ns-(?:settings|preview|command|group-[a-z-]+)$/.test(hash)) {
      // An in-page jump has scrolled the page. Keep the theme when copying or reloading the link.
      globalThis.history.replaceState(null, '', previewFragment);
    }
  });
  q('[data-preset-import]').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = codeField.value.trim();
    if (!input) {
      // The browser says that the field needs a value.
      codeField.value = '';
      return void codeField.reportValidity();
    }
    opening = opening.then(() => open(input)).catch(fail);
  });
  codeField.addEventListener('input', () => showCodeError(''));

  onClick('[data-copy]', async (button) => {
    const kind = button.dataset.copy!;
    const command = kind === 'command'
      ? q(`[data-command-for="${use}"] [data-preset-command]`)
      : button.closest('[data-code-block]')?.querySelector('[data-preset-command]');
    const themeCode = code.value;
    const value = command?.textContent ?? (kind === 'link' ? location.href : themeCode);
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      if (command) getSelection()?.selectAllChildren(command);
      else {
        // The link has no place of its own. It stands in the field of the code while it is selected.
        code.value = value;
        code.addEventListener('blur', () => {
          if (code.value === value) code.value = themeCode;
        }, { once: true });
        code.focus();
        code.select();
      }
      return say(status.dataset.noCopy!);
    }
    const next = kind === 'command' && use !== 'agent' &&
      iconsOf(history.look) !== DEFAULT_ICON_LIBRARY;
    if (next) say('Copied. The icons need one more step.', 15_000, q('[data-icon-step] a'));
    else say('Copied.');
    if (button.hasAttribute('data-copied')) return;
    const label = button.querySelector('[data-copy-label]');
    const before = label?.textContent;
    // The button keeps its width while it reports the copy.
    button.style.minWidth = `${button.offsetWidth}px`;
    button.setAttribute('data-copied', '');
    if (label) label.textContent = 'Copied';
    setTimeout(() => {
      if (label) label.textContent = before!;
      button.removeAttribute('data-copied');
      button.style.minWidth = '';
    }, 2000);
  });

  narrowLayout(root, frame);
  root.dataset.width = 'desktop';
  takeUse(use);
  showFields();
  await sync();
  lockAll(false);
  document.documentElement.dataset.builderReady = 'true';
}

if (typeof document !== 'undefined') {
  const root = document.querySelector<HTMLElement>('[data-builder]');
  const frame = document.querySelector<HTMLIFrameElement>('[data-component-preview]');
  if (root && frame) {
    builder(root, frame).catch(() => {
      const status = root.querySelector<HTMLElement>('[data-builder-status]')!;
      status.textContent = status.dataset.failed!;
    });
  }
}

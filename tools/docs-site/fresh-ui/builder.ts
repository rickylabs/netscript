import type { ThemeSettings } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import type { BrandOutcome } from './brand.ts';
import { settingsPanel } from './builder-panel.ts';
import {
  changeSetting,
  discard,
  type Look,
  type PartName,
  record,
  redo,
  sameLook,
  type ShownValue,
  shuffle,
  startHistory,
  switchTheme,
  undo,
  withSetting,
} from './builder-state.ts';
import {
  BRAND_CHOICES,
  DEFAULT_ICON_LIBRARY,
  DEFAULT_PRESET,
  DEFAULT_SCREEN,
  ICON_LIBRARIES,
} from './catalog.ts';

const FACETS = ['accent', 'gray', 'radius', 'density', 'type'] as const;
const FROM_THEME = 'From the theme';
const docsScheme = (): 'light' | 'dark' =>
  document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light';
const fromPreview = (event: MessageEvent, frame: HTMLIFrameElement, type: string): boolean =>
  event.origin === location.origin && event.source === frame.contentWindow &&
  event.data?.type === type;

/** Component reference previews follow the docs scheme and grow to their content. */
function reference(frame: HTMLIFrameElement): void {
  const post = (): void =>
    frame.contentWindow?.postMessage(
      { type: 'ns-builder-state', state: { scheme: docsScheme() } },
      location.origin,
    );
  addEventListener('message', (event) => {
    if (fromPreview(event, frame, 'ns-preview-ready')) post();
    if (!fromPreview(event, frame, 'ns-doc-preview-size')) return;
    const height = Number(event.data.height);
    if (Number.isFinite(height)) frame.style.height = `${Math.max(240, Math.min(2000, height))}px`;
  });
  new MutationObserver(post).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-scheme'],
  });
}

/**
 * The theme builder. Every theme, its code and its facets live in the static page, so a visit and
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
  const themes = all<HTMLInputElement>('input[name="theme"]');
  const card = (id: string): HTMLInputElement => themes.find((input) => input.value === id)!;
  const code = q<HTMLTextAreaElement>('[data-preset-code]');
  const codeField = q<HTMLInputElement>('#ns-preset-import');
  const status = q<HTMLElement>('[data-builder-status]');
  const full = q<HTMLAnchorElement>('[data-full-page]');
  const pairs = q<HTMLDetailsElement>('[data-pairs]');
  const pairsBody = q<HTMLElement>('[data-pairs-body]');
  const pairsTitle = q<HTMLElement>('[data-pairs-title]');
  const panel = settingsPanel(root);
  const previewUrl = new URL(frame.src, location.href);
  const start: Look = { theme: DEFAULT_PRESET, settings: {} };
  let history = startHistory(start);
  const locks = new Set<PartName>();
  let screen = DEFAULT_SCREEN;
  /** The page still starts, or a code is being opened. */
  let waiting = true;
  let use = 'new';
  let explicitScheme: 'light' | 'dark' | undefined;
  const scheme = (): 'light' | 'dark' => explicitScheme ?? docsScheme();
  const say = (message: string): void => {
    status.textContent = message;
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
  const iconLabel = (id: string): string => radio('icons', id)?.dataset.label ?? id;

  const read = async (input: string): Promise<Look> => {
    const known = themes.find((entry) => entry.dataset.code === input);
    if (known) return { theme: known.value, settings: {} };
    const { theme, settings, complete } = await (await import('./preset.ts'))
      .readChoice(input, themes.map(({ value }) => value));
    if (complete) return { theme, settings };
    const look = switchTheme(history.look, theme, locks, shown);
    return settings.icons ? withSetting(look, 'icons', settings.icons) : look;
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
  const keyOf = ({ theme, settings }: Look): string =>
    [theme, settings.primary, settings['primary-dark']].join();
  /** What a setting shows now. The icons do not depend on the theme. */
  const shown: ShownValue = (name) => {
    if (name === 'icons') return undefined;
    const { look } = history;
    const outcome = checked?.key === keyOf(look) ? checked.outcome : undefined;
    return outcome?.[name === 'primary' ? 'light' : 'dark'] ?? look.settings.primary ??
      themeColor(look.theme, name);
  };
  /** What the reader entered, as the preview gets it: empty until the theme function reads it. */
  const noColors = { primary: '', primaryDark: '' };

  /** Apply the colors to the selected theme. Their module loads with the first color. */
  const checkColor = async (
    id: number,
    look: Look,
  ): Promise<{ accepted: typeof noColors; css: string; settings: ThemeSettings }> => {
    const { theme, settings } = look;
    const colors = {
      primary: settings.primary ?? '',
      primaryDark: settings['primary-dark'] ?? '',
    };
    const given = !!(colors.primary || colors.primaryDark);
    let own: ThemeSettings = {};
    let css = '';
    let failed = false;
    try {
      if (given || pairs.open || checked) {
        const key = keyOf(look);
        if (checked?.key !== key) {
          colorPanel ??= await import('./brand-panel.ts');
          const outcome = await colorPanel.showColors(root, theme, colors, () => id === renders);
          if (id === renders) checked = { key, outcome };
          ({ css, settings: own } = outcome);
        } else ({ css, settings: own } = checked.outcome);
      }
    } catch {
      // The theme still applies. The code keeps the color, so a reload can check it.
      failed = true;
      own = Object.fromEntries(
        Object.entries({ primary: colors.primary, 'primary-dark': colors.primaryDark })
          .filter(([, value]) => /^#[\da-f]{6}$/i.test(value)),
      );
    }
    if (id === renders) {
      if (failed) {
        checked = undefined;
        pairsBody.replaceChildren(pairs.dataset.failed!);
      } else if (pairs.open && checked) {
        colorPanel!.showPairs(pairsBody, checked.outcome, scheme());
      }
      const outcome = failed ? undefined : checked?.outcome;
      const wrong = outcome?.invalid &&
        (outcome.invalid === 'primary' ? 'primary' : 'primary-dark');
      // Text that is not a color stays in its field with the reason. It is not a setting.
      if (wrong && history.look.settings[wrong]) {
        history = discard(history, wrong);
        checked = { key: keyOf(history.look), outcome: checked!.outcome };
      }
      const unchecked = given && failed;
      pairs.toggleAttribute('data-unchecked', unchecked);
      pairsTitle.textContent = pairsTitle.dataset[unchecked ? 'unchecked' : 'readable']!;
      for (
        const [name, value] of [['primary', outcome?.light], [
          'primary-dark',
          outcome?.dark,
        ]] as const
      ) {
        // A chip shows the color that buttons really have, also when it is the one of the theme.
        const color = value ?? themeColor(theme, name);
        q<HTMLElement>(`[data-color-chip="${name}"]`).style.setProperty('--chip', color);
        q<HTMLInputElement>(`[data-color-picker="${name}"]`).value = color;
        if (name === wrong) continue;
        q<HTMLInputElement>(`[data-color-field="${name}"]`).value = settings[name] ?? '';
      }
    }
    const accepted = css
      ? { primary: own.primary ?? '', primaryDark: own['primary-dark'] ?? '' }
      : noColors;
    return { accepted, css, settings: own };
  };

  const stateOf = (look: Look, accepted: typeof noColors) => ({
    theme: look.theme,
    scheme: scheme(),
    icons: iconsOf(look),
    component: screen,
    ...accepted,
  });
  /** The last complete state. A preview that gets ready during a color check receives this one. */
  let settled: ReturnType<typeof stateOf> & { brandCss: string } | undefined;
  const post = (): void => {
    if (!settled) return;
    frame.contentWindow?.postMessage(
      { type: 'ns-builder-state', state: settled },
      location.origin,
    );
  };

  /** Show which settings differ from the theme, in their rows and in the header of their group. */
  const showChanges = (look: Look): void => {
    for (const button of all('[data-back]')) {
      const changed = button.dataset.back! in look.settings;
      button.hidden = !changed;
      button.closest('[data-setting]')!.toggleAttribute('data-changed', changed);
    }
    for (const group of all('[data-group]')) {
      const count = group.querySelectorAll('[data-changed]').length;
      const key = group.dataset.group!;
      if (key === 'theme') continue;
      text(`[data-group-count="${key}"]`, count ? `${count} changed` : '');
    }
    const color = q('[data-current="primary"]').textContent!;
    text('[data-group-values="theme"]', card(look.theme).dataset.label!);
    text('[data-group-values="color"]', color);
    text('[data-group-values="details"]', iconLabel(iconsOf(look)));
    const off = (selector: string, disabled: boolean): void => {
      for (const button of all(selector)) button.setAttribute('aria-disabled', String(disabled));
    };
    off('[data-undo]', !history.past.length);
    off('[data-redo]', !history.future.length);
    off('[data-reset]', sameLook(look, start) && !locks.size);
  };

  const sync = async (): Promise<void> => {
    const id = ++renders;
    const color = await checkColor(id, history.look);
    if (id !== renders) return;
    const { look } = history;
    const selected = card(look.theme);
    const data = selected.dataset;
    selected.checked = true;
    panel.nameTheme(selected);
    for (const facet of FACETS) {
      const value = data[facet] ?? '';
      const input = radio(facet, value);
      if (input) input.checked = true;
      text(`[data-current="${facet}"]`, input?.dataset.label ?? value);
    }
    const { primary, 'primary-dark': dark } = look.settings;
    text('[data-current="primary"]', color.settings.primary ?? primary ?? FROM_THEME);
    text(
      '[data-current="primary-dark"]',
      color.settings['primary-dark'] ?? dark ?? (primary ? 'Automatic' : FROM_THEME),
    );
    for (const input of all<HTMLInputElement>('input[name="primary"]')) {
      input.checked = input.value === color.settings.primary;
    }
    const icons = iconsOf(look);
    radio('icons', icons)!.checked = true;
    radio('screen', screen)!.checked = true;
    radio('scheme', scheme())!.checked = true;
    text('[data-current="icons"]', iconLabel(icons));
    root.dataset.scheme = scheme();
    showChanges(look);
    const state = stateOf(look, color.accepted);
    settled = { ...state, brandCss: color.css };
    post();
    const url = new URL(previewUrl);
    for (const [key, value] of Object.entries(state)) {
      if (value) url.searchParams.set(key, value);
    }
    full.href = url.href;
    text('[data-written-preset]', `"preset": "${look.theme}"`);
    text('[data-written-skill]', `fresh-ui-theme-${look.theme}`);
    text('[data-icon-provider]', `<IconProvider iconSet={ICON_SETS.${icons}}>`);
    const custom = icons !== DEFAULT_ICON_LIBRARY;
    q<HTMLElement>('[data-icon-note]').hidden = !custom;
    const own = custom || Object.keys(color.settings).length > 0
      ? (await import('./preset.ts')).writeChoice(look.theme, { ...color.settings, icons })
      : undefined;
    if (id !== renders) return;
    const value = own?.code ?? data.code!;
    text('[data-written-config]', `"style": "style-utility"${own?.config ?? ''}`);
    code.value = value;
    text('[data-written-code]', value);
    const share = new URL(location.href);
    share.searchParams.set('preset', value);
    globalThis.history.replaceState(null, '', share);
  };
  const update = (): void => {
    sync().catch(fail);
  };

  /** Read the result out once, when it is there and half a second passed without a change. */
  let reading: ReturnType<typeof setTimeout> | undefined;
  const updateAndRead = async (): Promise<void> => {
    clearTimeout(reading);
    const id = renders + 1;
    await sync();
    if (id !== renders) return;
    reading = setTimeout(() => {
      const current = (key: string): string => q(`[data-current="${key}"]`).textContent!;
      text(
        '[data-builder-result]',
        `${card(history.look.theme).dataset.label}. Brand: ${current('primary')}. In dark mode: ${
          current('primary-dark')
        }. Icons: ${current('icons')}.`,
      );
    }, 500);
  };
  const apply = (look: Look, dragged?: 'primary' | 'primary-dark'): void => {
    history = record(history, look, dragged);
    updateAndRead().catch(fail);
  };
  const step = (move: typeof undo): void => {
    const next = move(history);
    if (next.look === history.look) return;
    say('');
    history = next;
    updateAndRead().catch(fail);
  };
  const change = (name: 'primary' | 'primary-dark' | 'icons', value: string): Look =>
    changeSetting(history.look, name, value, locks, shown);
  const takeTheme = (theme: string): void => apply(switchTheme(history.look, theme, locks, shown));
  const takeShuffle = (): void => {
    const look = shuffle(history.look, locks, {
      themes: themes.map(({ value }) => value),
      colors: BRAND_CHOICES.map(({ color }) => color),
      icons: ICON_LIBRARIES.map(({ id }) => id),
    }, shown);
    say(sameLook(look, history.look) ? 'Every setting is locked, so shuffle changes nothing.' : '');
    apply(look);
  };
  const showLocks = (): void => {
    for (const button of all('[data-lock]')) {
      button.setAttribute('aria-pressed', String(locks.has(button.dataset.lock as PartName)));
    }
  };
  const takeScheme = (next: 'light' | 'dark'): void => {
    explicitScheme = next;
    update();
  };

  const query = new URL(location.href).searchParams.get('preset');
  if (query) {
    await read(query).then((look) => history = startHistory(look))
      .catch((error) => reject(query, error));
  }

  root.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.type !== 'radio') return;
    const { name, value } = input;
    say('');
    if (name === 'theme') takeTheme(value);
    else if (name === 'primary' || name === 'icons') {
      apply(change(name, value));
    } else if (name === 'screen') {
      screen = value;
      update();
    } else if (name === 'scheme') takeScheme(value as 'light' | 'dark');
    else if (name === 'width' || name === 'use') {
      root.dataset[name] = value;
      if (name === 'use') use = value;
    } else if ((FACETS as readonly string[]).includes(name)) {
      // A facet picks the closest shipped theme with that value: same design language first, then
      // the most matching facets, then catalog order.
      const { theme } = history.look;
      const current = card(theme).dataset;
      let best = theme;
      let score = -1;
      for (const candidate of themes) {
        const data = candidate.dataset;
        if (data[name] !== value) continue;
        const points = (data.language === current.language ? 8 : 0) +
          FACETS.filter((facet) => facet !== name && data[facet] === current[facet]).length;
        if (points > score) [best, score] = [candidate.value, points];
      }
      takeTheme(best);
      say(`${card(best).dataset.label} is the closest theme.`);
    }
  });
  addEventListener('message', (event) => {
    if (fromPreview(event, frame, 'ns-preview-ready')) post();
    if (fromPreview(event, frame, 'ns-preview-failed')) {
      say('A part of the preview did not load. Check your connection and try again.');
    }
    if (fromPreview(event, frame, 'ns-preview-screen') && radio('screen', event.data.screen)) {
      screen = event.data.screen;
      update();
    }
  });
  new MutationObserver(() => {
    if (!explicitScheme) update();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-scheme'] });

  for (const name of ['primary', 'primary-dark'] as const) {
    const recolor = (event: Event, dragged?: typeof name): void =>
      apply(change(name, (event.target as HTMLInputElement).value.trim()), dragged);
    const picker = q<HTMLInputElement>(`[data-color-picker="${name}"]`);
    picker.addEventListener('input', (event) => recolor(event, name));
    picker.addEventListener('change', (event) => recolor(event));
    q(`[data-color-field="${name}"]`).addEventListener('change', (event) => recolor(event));
  }
  pairs.addEventListener('toggle', () => pairs.open && update());
  const onClick = (selector: string, action: (button: HTMLElement) => void): void => {
    for (const button of all(selector)) button.addEventListener('click', () => action(button));
  };
  onClick('[data-back]', (button) => {
    apply(change(button.dataset.back as 'icons', ''));
    // The button goes away, so the focus moves to the row that it belongs to.
    button.closest('[data-setting]')!.querySelector<HTMLElement>('summary')!.focus();
  });
  onClick('[data-lock]', (button) => {
    const name = button.dataset.lock as PartName;
    if (!locks.delete(name)) locks.add(name);
    showLocks();
    showChanges(history.look);
  });
  onClick('[data-shuffle]', takeShuffle);
  onClick('[data-undo]', () => step(undo));
  onClick('[data-redo]', () => step(redo));
  onClick('[data-reset]', () => {
    say('');
    locks.clear();
    showLocks();
    apply(start);
  });
  root.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement;
    const typing = target.matches('textarea, input:not([type="radio"], [type="color"])');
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
  const open = async (input: string): Promise<void> => {
    // A code can need a module. A choice made while it loads would be lost.
    lockAll(true);
    try {
      history = record(history, await read(input));
    } catch (error) {
      return reject(input, error);
    } finally {
      lockAll(false);
    }
    const id = renders + 1;
    await updateAndRead();
    // A change that the reader made in the meantime has its own message.
    if (id !== renders) return;
    showCodeError('');
    say(
      'Theme code opened.' + (pairs.hasAttribute('data-unchecked') ? status.dataset.noColor! : ''),
    );
  };
  let opening = Promise.resolve();
  q('[data-preset-import]').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = codeField.value.trim();
    opening = opening.then(() => open(input)).catch(fail);
  });
  codeField.addEventListener('input', () => showCodeError(''));

  onClick('[data-copy]', async (button) => {
    const kind = button.dataset.copy!;
    const command = kind === 'command'
      ? q(`[data-command-for="${use}"] [data-preset-command]`)
      : root.querySelector(`[data-preset-command="${kind}"]`);
    const value = command?.textContent ?? (kind === 'link' ? location.href : code.value);
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      if (command) getSelection()?.selectAllChildren(command);
      else {
        code.focus();
        code.select();
      }
      return say(status.dataset.noCopy!);
    }
    say('Copied.');
    const label = button.querySelector('[data-copy-label]');
    if (!label || button.hasAttribute('data-copied')) return;
    const before = label.textContent;
    // The button keeps its width while it reports the copy.
    button.style.minWidth = `${button.offsetWidth}px`;
    button.setAttribute('data-copied', '');
    label.textContent = 'Copied';
    setTimeout(() => {
      label.textContent = before;
      button.removeAttribute('data-copied');
    }, 2000);
  });

  // On a narrow screen the settings follow the preview, also for the keyboard and screen readers.
  const narrow = matchMedia('(max-width: 960px)');
  const settings = q('#ns-settings');
  const view = q('.ns-builder__view');
  const place = (): void => {
    if (narrow.matches) view.after(settings);
    else view.before(settings);
  };
  if (narrow.matches) place();
  narrow.addEventListener('change', place);
  root.dataset.width = 'desktop';
  root.dataset.use = use;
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
  } else if (frame) reference(frame);
}

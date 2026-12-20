import type { ThemeSettings } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { DEFAULT_ICON_LIBRARY, DEFAULT_PRESET, DEFAULT_SCREEN } from './catalog.ts';

const FACETS = ['accent', 'gray', 'radius', 'density', 'type'] as const;
const docsScheme = (): string =>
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
  const radio = (name: string, value: string): HTMLInputElement | null =>
    root.querySelector(`input[name="${name}"][value="${CSS.escape(value)}"]`);
  const text = (selector: string, value: string): void => {
    for (const node of root.querySelectorAll<HTMLElement>(selector)) node.textContent = value;
  };
  const themes = [...root.querySelectorAll<HTMLInputElement>('input[name="theme"]')];
  const card = (id: string): HTMLInputElement => themes.find((input) => input.value === id)!;
  const code = q<HTMLTextAreaElement>('[data-preset-code]');
  const codeField = q<HTMLInputElement>('#ns-preset-import');
  const status = q<HTMLElement>('[data-builder-status]');
  const full = q<HTMLAnchorElement>('[data-full-page]');
  /** The color fields: `primary` for both schemes, `primaryDark` for a separate dark color. */
  const colorKeys = ['primary', 'primaryDark'] as const;
  const colorField = (key: string) => q<HTMLInputElement>(`[data-brand-color="${key}"]`);
  const colorSwatch = (key: string) => q<HTMLInputElement>(`[data-brand-swatch="${key}"]`);
  const previewUrl = new URL(frame.src, location.href);
  const defaults = card(DEFAULT_PRESET).dataset;
  let theme = DEFAULT_PRESET;
  let icons = DEFAULT_ICON_LIBRARY;
  let screen = DEFAULT_SCREEN;
  let explicitScheme: string | undefined;
  // `entered` is what the reader typed; `accepted` is empty until the theme function reads it.
  const noColors = { primary: '', primaryDark: '' };
  let entered = noColors;
  let accepted = noColors;
  const hasColor = (colors: typeof noColors): boolean => !!(colors.primary || colors.primaryDark);
  /** The stylesheet of the accepted colors. The preview applies it as is. */
  let brandCss = '';
  /** The accepted colors, as the theme code holds them. */
  let colorSettings: ThemeSettings = {};
  let renders = 0;
  const scheme = (): string => explicitScheme ?? docsScheme();
  const say = (message: string): void => {
    status.textContent = message;
  };
  const fail = (error: unknown): void =>
    say(error instanceof Error ? error.message : String(error));
  const showCodeError = (message: string): void => {
    codeField.setAttribute('aria-invalid', String(!!message));
    q('[data-import-message]').textContent = message;
  };
  const iconLabel = (id: string): string => radio('icons', id)?.dataset.label ?? id;
  const state = () => ({
    theme,
    scheme: scheme(),
    icons,
    component: screen,
    ...accepted,
  });
  /** The last complete state. A preview that gets ready during a color check receives this one. */
  let settled: ReturnType<typeof state> & { brandCss: string } | undefined;
  const post = (): void => {
    if (!settled) return;
    frame.contentWindow?.postMessage(
      { type: 'ns-builder-state', state: settled },
      location.origin,
    );
  };
  const choose = async (input: string): Promise<void> => {
    const known = themes.find((entry) => entry.dataset.code === input);
    const { settings, ...choice } = known
      ? { theme: known.value, settings: {} as ThemeSettings, complete: true }
      : await (await import('./preset.ts')).readChoice(input, themes.map(({ value }) => value));
    theme = choice.theme;
    icons = settings.icons ?? DEFAULT_ICON_LIBRARY;
    if (choice.complete) {
      entered = { primary: settings.primary ?? '', primaryDark: settings['primary-dark'] ?? '' };
    }
  };
  /** A code that cannot be read stays in its field, with the reason below it. */
  const reject = (input: string, error: unknown): void => {
    codeField.value = input;
    showCodeError((error as Error).message);
  };

  /** Apply the colors to the selected theme. Their module loads with the first color. */
  let panel: typeof import('./brand-panel.ts') | undefined;
  const checkColor = async (id: number): Promise<void> => {
    const colors = entered;
    const given = hasColor(colors);
    const message = q<HTMLElement>('[data-brand-message]');
    let css = '';
    let settings: ThemeSettings = {};
    try {
      if (given || panel) {
        panel ??= await import('./brand-panel.ts');
        ({ css, settings } = await panel.showColors(root, theme, colors, () => id === renders));
      } else message.textContent = '';
    } catch {
      // The theme still applies. The code keeps the color, so a reload can check it.
      settings = Object.fromEntries(
        [['primary', colors.primary], ['primary-dark', colors.primaryDark]]
          .filter(([, value]) => /^#[\da-f]{6}$/i.test(value)),
      );
      if (id === renders) {
        message.textContent = message.dataset.failed!;
        panel?.showLabel(root, colors);
      }
    }
    if (id !== renders) return;
    brandCss = css;
    colorSettings = settings;
    accepted = css ? colors : noColors;
    for (const key of colorKeys) {
      colorField(key).value = colors[key];
      if (!panel) colorSwatch(key).value = card(theme).dataset[key]!;
    }
    q<HTMLElement>('[data-brand-reset]').hidden = !given;
  };

  const sync = async (): Promise<void> => {
    const id = ++renders;
    await checkColor(id);
    if (id !== renders) return;
    const selected = card(theme);
    const data = selected.dataset;
    selected.checked = true;
    for (const facet of FACETS) {
      const value = data[facet] ?? '';
      const input = radio(facet, value);
      if (input) input.checked = true;
      text(`[data-current="${facet}"]`, input?.dataset.label ?? value);
    }
    if (accepted.primary) text('[data-current="accent"]', 'Your color');
    radio('icons', icons)!.checked = true;
    radio('screen', screen)!.checked = true;
    radio('scheme', scheme())!.checked = true;
    text('[data-current="theme"]', data.label!);
    text('[data-current="icons"]', iconLabel(icons));
    q('[data-current-thumb]').setAttribute(
      'style',
      selected.parentElement!.querySelector('.ns-thumb')!.getAttribute('style') ?? '',
    );
    root.dataset.scheme = scheme();
    settled = { ...state(), brandCss };
    post();
    const url = new URL(previewUrl);
    for (const [key, value] of Object.entries(state())) {
      if (value) url.searchParams.set(key, value);
    }
    full.href = url.href;
    // Diff against the default preset.
    let changed = 0;
    // An own color replaces the accent of the theme, so one row tells both.
    root.querySelector<HTMLElement>('[data-diff-row="accent"]')!.hidden = !!accepted.primary;
    const rows = root.querySelectorAll<HTMLElement>('[data-diff-row]:not([hidden])');
    for (const row of rows) {
      const key = row.dataset.diffRow!;
      const from = row.querySelector<HTMLElement>('[data-diff-from]')!.textContent;
      const to = key === 'theme'
        ? data.label!
        : key === 'icons'
        ? iconLabel(icons)
        : root.querySelector(`[data-current="${key}"]`)!.textContent;
      row.querySelector<HTMLElement>('[data-diff-to]')!.textContent = to;
      row.toggleAttribute('data-changed', from !== to);
      if (from !== to) changed++;
    }
    text(
      '[data-diff-summary]',
      changed
        ? `${changed} of ${rows.length} settings differ from the default, ${defaults.label}.`
        : `Same values as the default, ${defaults.label}.`,
    );
    text('[data-diff-preset]', `"preset": "${theme}"`);
    text('[data-diff-skill]', `.agents/skills/fresh-ui-theme-${theme}/`);
    text('[data-icon-provider]', `<IconProvider iconSet={ICON_SETS.${icons}}>`);
    const custom = icons !== DEFAULT_ICON_LIBRARY;
    q<HTMLElement>('[data-icon-note]').hidden = !custom;
    const own = custom || Object.keys(colorSettings).length > 0
      ? (await import('./preset.ts')).writeChoice(theme, { ...colorSettings, icons })
      : undefined;
    if (id !== renders) return;
    const value = own?.code ?? data.code!;
    text('[data-diff-config]', `"style": "style-utility"${own?.config ?? ''}`);
    code.value = value;
    for (const node of root.querySelectorAll<HTMLElement>('[data-preset-command]')) {
      node.textContent = node.textContent!.replace(/ns2_[\w.-]+/, value);
    }
    const share = new URL(location.href);
    share.searchParams.set('preset', value);
    history.replaceState(null, '', share);
  };
  const update = (): void => {
    sync().catch(fail);
  };

  const query = new URL(location.href).searchParams.get('preset');
  if (query) await choose(query).catch((error) => reject(query, error));

  root.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.type !== 'radio') return;
    say('');
    if (input.name === 'theme') theme = input.value;
    else if (input.name === 'icons') icons = input.value;
    else if (input.name === 'screen') screen = input.value;
    else if (input.name === 'scheme') explicitScheme = input.value;
    else if ((FACETS as readonly string[]).includes(input.name)) {
      // A facet picks the closest shipped preset with that value: same design language first,
      // then the most matching facets, then catalog order.
      const current = card(theme).dataset;
      let best = theme;
      let score = -1;
      for (const candidate of themes) {
        const data = candidate.dataset;
        if (data[input.name] !== input.value) continue;
        const points = (data.language === current.language ? 8 : 0) +
          FACETS.filter((facet) => facet !== input.name && data[facet] === current[facet]).length;
        if (points > score) [best, score] = [candidate.value, points];
      }
      theme = best;
      say(`${card(best).dataset.label} is the closest shipped preset.`);
    } else return;
    update();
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

  for (const key of colorKeys) {
    const recolor = (event: Event): void => {
      entered = { ...entered, [key]: (event.target as HTMLInputElement).value.trim() };
      update();
    };
    colorSwatch(key).addEventListener('input', recolor);
    colorField(key).addEventListener('change', recolor);
  }
  q('[data-brand-reset]').addEventListener('click', () => {
    entered = noColors;
    update();
    colorField('primary').focus();
  });
  // Enter in the color field applies the color; the panel has nothing to submit.
  q('[data-builder-controls]').addEventListener('submit', (event) => event.preventDefault());

  const lock = (locked: boolean): void => {
    for (const fieldset of root.querySelectorAll<HTMLFieldSetElement>('[data-builder-lock]')) {
      fieldset.disabled = locked;
    }
  };
  const open = async (input: string): Promise<void> => {
    // A code can need a module. A choice made while it loads would be lost.
    lock(true);
    try {
      await choose(input);
    } catch (error) {
      return reject(input, error);
    } finally {
      lock(false);
    }
    const id = renders + 1;
    await sync();
    // A change that the reader made in the meantime has its own message.
    if (id !== renders) return;
    showCodeError('');
    say(
      'Theme code opened.' +
        (hasColor(entered) && !hasColor(accepted) ? status.dataset.noColor! : ''),
    );
  };
  let opening = Promise.resolve();
  q('[data-preset-import]').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = codeField.value.trim();
    opening = opening.then(() => open(input)).catch(fail);
  });
  codeField.addEventListener('input', () => showCodeError(''));
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
    button.addEventListener('click', async () => {
      const kind = button.dataset.copy!;
      const command = root.querySelector(`[data-preset-command="${kind}"]`);
      const value = command?.textContent ?? (kind === 'link' ? location.href : code.value);
      try {
        await navigator.clipboard.writeText(value);
        say('Copied.');
      } catch {
        if (command) getSelection()?.selectAllChildren(command);
        else {
          code.focus();
          code.select();
        }
        say(status.dataset.noCopy!);
      }
    });
  }
  // Stacked layouts start with the theme cards folded so the preview stays close to the top.
  if (matchMedia('(max-width: 960px)').matches) {
    q<HTMLDetailsElement>('[data-pick="theme"]').open = false;
  }
  await sync();
  lock(false);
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

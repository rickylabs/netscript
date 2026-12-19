import type { BrandOutcome } from './brand.ts';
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
 * The theme builder. Every choice, preset code and facet lives in the static page, so the
 * default and shared-link paths need no catalog request; only non-default icon codes load the
 * CLI codec on demand.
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
  const status = q<HTMLElement>('[data-builder-status]');
  const full = q<HTMLAnchorElement>('[data-full-page]');
  const color = q<HTMLInputElement>('[data-brand-color]');
  const swatch = q<HTMLInputElement>('[data-brand-swatch]');
  const previewUrl = new URL(frame.src, location.href);
  const defaults = card(DEFAULT_PRESET).dataset;
  let theme = DEFAULT_PRESET;
  let icons = DEFAULT_ICON_LIBRARY;
  let screen = DEFAULT_SCREEN;
  let explicitScheme: string | undefined;
  // `primary` is what the reader entered; `accepted` is empty until the theme function allows it.
  let primary = '';
  let accepted = '';
  /** The stylesheet of the accepted color. The preview applies it as is. */
  let brandCss = '';
  let renders = 0;
  const scheme = (): string => explicitScheme ?? docsScheme();
  const say = (message: string): void => {
    status.textContent = message;
  };
  const fail = (error: unknown): void =>
    say(error instanceof Error ? error.message : String(error));
  const iconLabel = (id: string): string => radio('icons', id)?.dataset.label ?? id;
  const state = () => ({
    theme,
    scheme: scheme(),
    icons,
    component: screen,
    primary: accepted,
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
    const choice = known
      ? { theme: known.value, iconLibrary: DEFAULT_ICON_LIBRARY }
      : (await import(
        './preset.ts'
      )).supportedPreset(input, themes.map((entry) => entry.value));
    theme = choice.theme;
    icons = choice.iconLibrary;
  };

  /** Check the color on the selected theme. The checker loads with the first color. */
  const checkColor = async (id: number): Promise<void> => {
    let outcome: BrandOutcome | undefined;
    try {
      if (primary) outcome = await (await import('./brand.ts')).brandTheme(theme, primary);
    } catch {
      // Without the checker the theme still applies, with its own color.
      const message = 'The color check did not load. Reload this page to try again.';
      outcome = { css: '', message, failures: [] };
    }
    if (id !== renders) return;
    brandCss = outcome?.css ?? '';
    accepted = brandCss ? primary : '';
    color.value = primary;
    if (/^#[\da-f]{6}$/i.test(primary)) swatch.value = primary;
    const failures = (outcome?.failures ?? []).map((failure) => {
      const item = document.createElement('li');
      item.textContent = failure;
      return item;
    });
    q('[data-brand-message]').textContent = outcome?.message ?? '';
    q('[data-brand-failures]').replaceChildren(...failures);
    q<HTMLElement>('[data-brand-reset]').hidden = !primary;
    q<HTMLElement>('[data-brand-command]').hidden = !accepted;
    text('[data-current="brand"]', accepted || 'From the theme');
    const command = q('[data-preset-command="ui:theme"]');
    command.textContent = command.textContent!.replace(/"[^"]*"/, () => `"${accepted}"`);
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
    const rows = root.querySelectorAll<HTMLElement>('[data-diff-row]');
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
    q('[data-diff-config]').innerHTML = `<code>"style": "style-utility"${
      custom ? `, "iconLibrary": "${icons}"` : ''
    }</code>`;
    const value = custom
      ? (await import('./preset.ts')).builderCode({ theme, iconLibrary: icons })
      : data.code!;
    if (id !== renders) return;
    code.value = value;
    for (const node of root.querySelectorAll<HTMLElement>('[data-preset-command]')) {
      node.textContent = node.textContent!.replace(/ns1_[\w-]+/, value);
    }
    const share = new URL(location.href);
    share.searchParams.set('preset', value);
    if (accepted) share.searchParams.set('primary', accepted);
    else share.searchParams.delete('primary');
    history.replaceState(null, '', share);
  };
  const update = (): void => {
    sync().catch(fail);
  };

  const shared = new URL(location.href).searchParams;
  const query = shared.get('preset');
  if (query) {
    await choose(query).catch(fail);
  }
  primary = shared.get('primary')?.trim() ?? '';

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
    if (fromPreview(event, frame, 'ns-preview-screen') && radio('screen', event.data.screen)) {
      screen = event.data.screen;
      update();
    }
  });
  new MutationObserver(() => {
    if (!explicitScheme) update();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-scheme'] });

  const recolor = (value: string): void => {
    primary = value.trim();
    update();
  };
  swatch.addEventListener('input', () => recolor(swatch.value));
  color.addEventListener('change', () => recolor(color.value));
  q('[data-brand-reset]').addEventListener('click', () => {
    recolor('');
    color.focus();
  });
  // Enter in the color field applies the color; the panel has nothing to submit.
  q('[data-builder-controls]').addEventListener('submit', (event) => event.preventDefault());

  const form = q<HTMLFormElement>('[data-preset-import]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const input = String(new FormData(form).get('preset') ?? '').trim();
      await choose(input);
      if (/^https?:/.test(input)) {
        primary = new URL(input).searchParams.get('primary')?.trim() ?? '';
      }
      await sync();
      say(primary && !accepted ? 'Preset applied without the color.' : 'Preset applied.');
    } catch (error) {
      fail(error);
    }
  });
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
    button.addEventListener('click', async () => {
      const kind = button.dataset.copy!;
      const value = kind === 'link'
        ? location.href
        : kind === 'code'
        ? code.value
        : q(`[data-preset-command="${kind}"]`).textContent!;
      try {
        await navigator.clipboard.writeText(value);
        say('Copied.');
      } catch {
        code.focus();
        code.select();
        say('Copy is unavailable here. Select the text and copy it.');
      }
    });
  }
  // Stacked layouts start with the theme cards folded so the preview stays close to the top.
  if (matchMedia('(max-width: 960px)').matches) {
    q<HTMLDetailsElement>('[data-pick="theme"]').open = false;
  }
  await sync();
  for (const fieldset of root.querySelectorAll<HTMLFieldSetElement>('[data-builder-lock]')) {
    fieldset.disabled = false;
  }
  document.documentElement.dataset.builderReady = 'true';
}

if (typeof document !== 'undefined') {
  const root = document.querySelector<HTMLElement>('[data-builder]');
  const frame = document.querySelector<HTMLIFrameElement>('[data-component-preview]');
  if (root && frame) {
    builder(root, frame).catch(() => {
      const status = document.querySelector('[data-builder-status]');
      if (status) {
        status.textContent = 'The builder could not start. Reload this page to try again.';
      }
    });
  } else if (frame) reference(frame);
}

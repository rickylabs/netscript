/**
 * The settings panel of the theme builder: groups that close each other, search, the list of all
 * themes and the field for a code. It changes what is visible and no setting.
 */
import { type Findable, findSettings } from './builder-state.ts';

/** Open and close the parts of the panel that a button or a code controls. */
export interface SettingsPanel {
  /** Show or hide the field for a theme code. */
  showCodeField(open: boolean): void;
  /** Name the theme on the button of the list when the list has it. */
  nameTheme(input: HTMLInputElement): void;
}

/** Open one header and close the others, without moving the header under the pointer. */
function openOneAtATime(items: readonly HTMLDetailsElement[], root: HTMLElement): void {
  for (const item of items) {
    const header = item.querySelector('summary')!;
    header.addEventListener('click', () => {
      if (item.open || root.hasAttribute('data-finding')) return;
      const before = header.getBoundingClientRect().top;
      for (const other of items) if (other !== item) other.open = false;
      const moved = header.getBoundingClientRect().top - before;
      if (moved) scrollBy({ top: moved, behavior: 'instant' });
    });
  }
}

/** Connect the panel. The settings themselves belong to the builder. */
export function settingsPanel(root: HTMLElement): SettingsPanel {
  const q = <T extends Element>(selector: string): T => root.querySelector<T>(selector)!;
  const all = <T extends Element>(selector: string, parent: ParentNode = root): T[] => [
    ...parent.querySelectorAll<T>(selector),
  ];
  const groups = all<HTMLDetailsElement>('[data-group]');
  const rows = all<HTMLDetailsElement>('.ns-row');
  openOneAtATime(groups, root);
  openOneAtATime(rows, root);

  // A choice in the toolbar of the preview opens its group.
  for (const link of all<HTMLElement>('[data-choose]')) {
    link.addEventListener('click', () => {
      for (const group of groups) group.open = group.dataset.group === link.dataset.choose;
    });
  }

  // The list of the other themes.
  const more = q<HTMLButtonElement>('[data-more-themes]');
  const list = q<HTMLElement>('#ns-more-themes');
  const sign = more.querySelector('.ns-thumb')!;
  const count = sign.textContent;
  /** The chosen theme when only the list shows it. */
  let listed = '';
  const nameMore = (): void => {
    const label = q<HTMLElement>('[data-more-label]');
    const { all = '', fewer = '' } = label.dataset;
    label.textContent = list.hidden ? listed || all : fewer;
    sign.textContent = list.hidden ? count : '−';
    more.ariaLabel = list.hidden && listed ? `${listed}. ${all}` : null;
    more.toggleAttribute('data-selected', list.hidden && !!listed);
  };
  more.addEventListener('click', () => {
    list.hidden = !list.hidden;
    more.setAttribute('aria-expanded', String(!list.hidden));
    nameMore();
  });

  // The field for a code.
  const openCode = q<HTMLButtonElement>('[data-open-code]');
  const codeForm = q<HTMLElement>('#ns-open-code');
  const showCodeField = (open: boolean): void => {
    codeForm.hidden = !open;
    openCode.setAttribute('aria-expanded', String(open));
  };
  openCode.addEventListener('click', () => {
    showCodeField(!!codeForm.hidden);
    if (!codeForm.hidden) q<HTMLElement>('#ns-preset-import').focus();
  });

  // Search. It opens what it finds and puts every part back afterwards.
  const find = q<HTMLInputElement>('[data-find]');
  const settings = all<HTMLElement>('[data-setting]');
  const facets = q<HTMLDetailsElement>('[data-facets]');
  const options = (setting: HTMLElement) =>
    all<HTMLElement>('[data-option]', setting).map((option) => {
      const { value, dataset } = option.querySelector('input')!;
      return { option, value, words: `${dataset.words ?? ''} ${dataset.label ?? ''}` };
    });
  let before: (() => void) | undefined;
  const search = (): void => {
    const query = find.value.trim();
    const entries: Findable[] = settings.map((setting) => ({
      name: setting.dataset.setting!,
      words: setting.dataset.words!,
      values: options(setting),
    }));
    const found = findSettings(query, entries);
    const searching = query.length > 0;
    if (searching && !before) {
      const open = [...groups, ...rows, facets].map((item) => [item, item.open] as const);
      const { hidden } = list;
      before = () => {
        for (const [item, was] of open) item.open = was;
        list.hidden = hidden;
      };
    }
    root.toggleAttribute('data-finding', searching);
    for (const setting of settings) {
      const values = found.get(setting.dataset.setting!);
      setting.hidden = searching && values === undefined;
      for (const { option, value } of options(setting)) {
        option.hidden = values instanceof Set && !values.has(value);
      }
      const row = setting.querySelector<HTMLDetailsElement>('.ns-row');
      if (searching && row) row.open = values instanceof Set || found.size === 1;
    }
    for (const part of all<HTMLElement>('[data-option-group]')) {
      part.hidden = !all('[data-option]:not([hidden])', part).length;
    }
    facets.hidden = !all('[data-setting]:not([hidden])', facets).length;
    more.hidden = searching;
    if (searching) {
      facets.open = true;
      list.hidden = false;
    }
    for (const group of groups) {
      group.hidden = searching && !all('[data-setting]:not([hidden])', group).length;
      if (searching) group.open = true;
    }
    if (!searching) {
      before?.();
      before = undefined;
      nameMore();
    }
    q('[data-find-result]').textContent = !searching
      ? ''
      : found.size
      ? `${found.size} ${found.size === 1 ? 'setting' : 'settings'} found.`
      : `No setting matches "${query}".`;
  };
  find.addEventListener('input', search);
  find.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !find.value) return;
    event.preventDefault();
    find.value = '';
    search();
  });

  return {
    showCodeField,
    nameTheme: (input) => {
      listed = list.contains(input) ? input.dataset.label! : '';
      nameMore();
    },
  };
}

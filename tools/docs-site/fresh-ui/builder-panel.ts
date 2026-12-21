/**
 * The settings panel of the theme builder: groups that close each other, search, the list of all
 * themes and the field for a code. It changes what is visible and no setting.
 */

/** Open and close the parts of the panel that a button or a code controls. */
export interface SettingsPanel {
  /** Reveal one whole group, clearing any search that hides its contents. */
  showGroup(name: string): void;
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

  // A choice beside the preview opens just its group.
  const showGroup = (name: string): void => {
    if (find.value) {
      find.value = '';
      search();
    }
    for (const group of groups) group.open = group.dataset.group === name;
  };
  for (const link of all<HTMLElement>('[data-choose]')) {
    link.addEventListener('click', () => showGroup(link.dataset.choose!));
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
  const expandThemes = (expanded: boolean): void => {
    list.hidden = !expanded;
    more.setAttribute('aria-expanded', String(!list.hidden));
    nameMore();
  };
  expandThemes(matchMedia('(min-width: 1101px)').matches);
  more.addEventListener('click', () => expandThemes(!!list.hidden));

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
  const result = q('[data-find-result]');
  let runSearch: (() => void) | undefined;
  const search = (): void => {
    if (runSearch) return runSearch();
    if (!find.value.trim()) {
      result.textContent = '';
      return;
    }
    import('./builder-search.ts').then(({ settingsSearch }) => {
      if (runSearch) return;
      runSearch = settingsSearch(root, nameMore);
      runSearch();
    }).catch(() => {
      if (find.value.trim()) {
        result.textContent = 'Search could not load. Reload the page to try again.';
      }
    });
  };
  find.addEventListener('input', search);
  find.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !find.value) return;
    event.preventDefault();
    find.value = '';
    search();
  });

  return {
    showGroup,
    showCodeField,
    nameTheme: (input) => {
      listed = list.contains(input) ? input.dataset.label! : '';
      nameMore();
    },
  };
}

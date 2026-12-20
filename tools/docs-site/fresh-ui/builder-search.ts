/** One setting with the words that find it, and its values with theirs. */
export interface Findable {
  readonly name: string;
  readonly words: string;
  readonly values?: readonly { readonly value: string; readonly words: string }[];
}

const wordsOf = (text: string): string[] =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replaceAll('colour', 'color').replaceAll('grey', 'gray')
    // A font without serifs is not an answer to "serif".
    .replace(/sans[\s-]+serif/g, 'sans')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Find settings and values by the beginning of words. Returns each setting that matches, with the
 * values to show: all of them when the setting itself matches, else only the matching ones.
 */
export function findSettings(
  query: string,
  entries: readonly Findable[],
): Map<string, ReadonlySet<string> | 'all'> {
  const wanted = wordsOf(query);
  const matches = (text: string): boolean => {
    const words = wordsOf(text);
    return wanted.every((start) => words.some((word) => word.startsWith(start)));
  };
  const found = new Map<string, ReadonlySet<string> | 'all'>();
  if (!wanted.length) return found;
  for (const { name, words, values = [] } of entries) {
    if (matches(words)) found.set(name, 'all');
    else {
      const some = values.filter((entry) => matches(`${words} ${entry.words}`));
      if (some.length) found.set(name, new Set(some.map(({ value }) => value)));
    }
  }
  return found;
}

/** Keep the open groups and restore them when the field is cleared. */
export function settingsSearch(root: HTMLElement, nameMore: () => void): () => void {
  const q = <T extends Element>(selector: string): T => root.querySelector<T>(selector)!;
  const all = <T extends Element>(selector: string, parent: ParentNode = root): T[] => [
    ...parent.querySelectorAll<T>(selector),
  ];
  const groups = all<HTMLDetailsElement>('[data-group]');
  const rows = all<HTMLDetailsElement>('.ns-row');
  const find = q<HTMLInputElement>('[data-find]');
  const more = q<HTMLButtonElement>('[data-more-themes]');
  const list = q<HTMLElement>('#ns-more-themes');
  const settings = all<HTMLElement>('[data-setting]');
  const facets = q<HTMLDetailsElement>('[data-facets]');
  const options = (setting: HTMLElement) =>
    all<HTMLElement>('[data-option]', setting).map((option) => {
      const { value, dataset } = option.querySelector('input')!;
      return { option, value, words: `${dataset.words ?? ''} ${dataset.label ?? ''}` };
    });
  let before: (() => void) | undefined;
  return (): void => {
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
}

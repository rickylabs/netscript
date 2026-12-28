/** The light between a line of code and what it gives. Both get it when the pointer is on one. */

export interface Highlight {
  /** Light the lines and results with one of these names, or none of them. */
  light(names: readonly string[]): void;
}

/** `also` lights what a chapter draws itself. */
export function highlight(
  figure: HTMLElement,
  also: (names: readonly string[]) => void = () => {},
): Highlight {
  const results = [...figure.querySelectorAll<HTMLElement>('[data-to]')];

  const light = (names: readonly string[]) => {
    figure.toggleAttribute('data-on', names.length > 0);
    for (const line of figure.querySelectorAll<HTMLElement>('.ln')) {
      line.toggleAttribute('data-lit', namesOf(line).some((name) => names.includes(name)));
    }
    for (const result of results) {
      result.toggleAttribute('data-lit', names.includes(result.dataset.to!));
    }
    also(names);
  };

  for (const result of results) {
    const on = () => light([result.dataset.to!]);
    const off = () => light([]);
    result.addEventListener('pointerenter', ({ pointerType }) => pointerType === 'mouse' && on());
    result.addEventListener('pointerleave', ({ pointerType }) => pointerType === 'mouse' && off());
    result.addEventListener('focusin', on);
    result.addEventListener('focusout', off);
  }
  figure.addEventListener('pointerover', ({ target, pointerType }) => {
    const line = pointerType === 'mouse' && (target as Element).closest<HTMLElement>('.ln');
    if (line) light(namesOf(line));
  });
  figure.addEventListener('pointerleave', () => light([]));
  return { light };
}

function namesOf({ dataset }: HTMLElement): string[] {
  return dataset.k?.split(' ') ?? [];
}

/** Where the submenus of a menu open, and how the menu stays in the window while one is open. */

/** Beside the menu, or in the menu below the row that opens it. */
export type SubmenuPlace = 'right-start' | 'left-start' | 'below';

/** The place for the submenus of a menu, and the lengths of its theme that the style sheet needs. */
export interface SubmenuLayout {
  readonly place: SubmenuPlace;
  /** Rows go from edge to edge. */
  readonly flush: boolean;
  readonly lengths: Readonly<Record<string, string>>;
}

const SLOT = ':scope > .ns-menu-items__submenu > .ns-menu-items__slot';

const px = (value: string): number => parseFloat(value) || 0;

/** The layer above the page that carries a menu. A menu below its row is a part of an outer menu. */
const layerOf = (menu: HTMLElement): HTMLElement => menu.closest<HTMLElement>('[popover]') ?? menu;

/**
 * The room in the window decides, with one answer for all rows of the menu. A submenu that fits on
 * neither side of its menu opens below its row.
 */
export function layoutSubmenus(menu: HTMLElement): SubmenuLayout {
  const style = getComputedStyle(menu);
  const submenus = [...menu.querySelectorAll<HTMLElement>(`${SLOT} > [role="menu"]`)];
  // A menu that is still growing has no padding yet. Its closed submenu has the same one.
  const { paddingTop, paddingBottom, paddingLeft } = getComputedStyle(submenus[0]);
  const row = submenus[0].querySelector('.ns-menu-items__item');
  const apart = row ? px(getComputedStyle(row).marginTop) : 0;
  const line = px(style.borderTopWidth), end = px(paddingBottom) + line;
  const side = px(paddingLeft), flush = side === 0;
  const lengths = Object.fromEntries(
    Object.entries({
      line,
      side: side + line,
      apart,
      head: px(paddingTop) + line + apart,
      foot: flush ? line : end + apart,
      end,
      cut: Math.round(px(style.borderTopLeftRadius) / 2),
    }).map(([name, value]) => [`--ns-menu-${name}`, `${value}px`]),
  );
  return { place: placeOf(menu, submenus, style), flush, lengths };
}

function placeOf(
  menu: HTMLElement,
  submenus: readonly HTMLElement[],
  style: CSSStyleDeclaration,
): SubmenuPlace {
  if (!menu.matches('[popover]')) return 'below';
  const widths = submenus.map((submenu) => {
    submenu.style.display = 'block';
    const width = submenu.offsetWidth;
    submenu.style.display = '';
    return width;
  });
  const beside = px(getComputedStyle(submenus[0].parentElement!).scrollMarginLeft);
  const room = Math.max(...widths) + 2 * beside;
  const { left, right } = menu.getBoundingClientRect();
  const fits = {
    'right-start': document.documentElement.clientWidth - right >= room,
    'left-start': left >= room,
  };
  // An inner menu goes on in the direction of the outer one, which covers the other side.
  if (menu.parentElement?.matches('.ns-menu-items__slot')) {
    const same = menu.dataset.placement === 'left-start' ? 'left-start' : 'right-start';
    return fits[same] ? same : 'below';
  }
  const [first, second] = style.direction === 'rtl'
    ? ['left-start', 'right-start'] as const
    : ['right-start', 'left-start'] as const;
  return fits[first] ? first : fits[second] ? second : 'below';
}

/** Style and height of a held layer before it was held. */
const held = new WeakMap<HTMLElement, { readonly area: string; readonly height: number }>();

/** Gives a layer its own place and size back. */
export function letGo(layer: HTMLElement): void {
  layer.removeAttribute('data-framed');
  const before = held.get(layer);
  if (!before) return;
  held.delete(layer);
  layer.style.removeProperty('max-block-size');
  layer.style.removeProperty('position-try-fallbacks');
  layer.style.setProperty('position-area', before.area);
}

/**
 * Gets a menu ready for the submenu that is about to grow in it. The menu keeps its side of the
 * button, and it grows until the end of the window. A menu that is longer scrolls in its frame.
 */
export function holdMenu(menu: HTMLElement): void {
  const layer = layerOf(menu), style = getComputedStyle(layer);
  const before = px(style.marginBlockStart), after = px(style.marginBlockEnd);
  const area = style.getPropertyValue('position-area');
  if (area && area !== 'none' && !held.has(layer)) {
    const height = Math.floor(layer.getBoundingClientRect().height);
    held.set(layer, { area: layer.style.getPropertyValue('position-area'), height });
    // The browser would also turn the kept side over, as it did with the side of the closed menu.
    layer.style.setProperty('position-try-fallbacks', 'none');
    layer.style.setProperty('position-area', area);
    layer.style.setProperty('max-block-size', `calc(100% - ${before + after}px)`);
  }
  // A menu without room on either side covers its button, and it already has the whole window. When
  // the window gets lower, a held side can also become too small. The browser then takes the other.
  if (layer.offsetHeight < (held.get(layer)?.height ?? 0)) letGo(layer);
  const { top, bottom } = layer.getBoundingClientRect();
  const limit = !held.has(layer)
    ? px(style.maxBlockSize) || innerHeight
    : area.includes('top')
    ? bottom - before
    : innerHeight - top - after;
  const slot = menu.querySelector<HTMLElement>(
    ':scope > [data-shown]:not([data-open]) > .ns-menu-items__slot',
  );
  const lines = layer.offsetHeight - layer.clientHeight;
  let needed = layer.scrollHeight + lines;
  if (slot) {
    const own = getComputedStyle(slot);
    const length = (name: string) => px(own.getPropertyValue(`--ns-menu-${name}`));
    needed += (slot.firstElementChild?.scrollHeight ?? 0) + 2 * length('head') +
      2 * length('foot') + 2 * px(own.scrollMarginTop);
  }
  layer.toggleAttribute('data-framed', needed > limit);
}

/** Gives a menu back its own size after the last submenu in it has closed. */
export function releaseMenu(menu: HTMLElement): void {
  const layer = layerOf(menu);
  // A submenu that is open in a menu beside this one is in another layer.
  if (layer.querySelector(':scope > [data-shown]')) return holdMenu(menu);
  letGo(layer);
}

/** Scrolls along while a submenu grows, so that it is in view. Its row stays in view too. */
export function followSubmenu(menu: HTMLElement): () => void {
  const layer = layerOf(menu);
  const slot = menu.querySelector<HTMLElement>(':scope > [data-shown] > .ns-menu-items__slot');
  const row = slot?.parentElement?.firstElementChild;
  if (!slot || !row) return () => {};
  const sizes = new ResizeObserver(() => {
    const frame = layer.getBoundingClientRect();
    const below = slot.getBoundingClientRect().bottom - frame.bottom;
    const above = row.getBoundingClientRect().top - frame.top - layer.clientTop;
    if (below > 0) layer.scrollTop += Math.min(below, Math.max(0, above));
  });
  sizes.observe(slot);
  return () => sizes.disconnect();
}

import { type ComponentType, hydrate, render, type VNode } from 'preact';
import { ICON_SETS, IconProvider } from '@netscript/fresh-ui/primitives';
import { DEFAULT_ICON_LIBRARY } from './catalog.ts';

/** A screen or a component example with one icon set. The site build renders the same tree. */
export function tree(View: ComponentType, icons: string): VNode {
  const iconSet = ICON_SETS[icons as keyof typeof ICON_SETS] ?? ICON_SETS[DEFAULT_ICON_LIBRARY];
  return (
    <IconProvider iconSet={iconSet}>
      <View />
    </IconProvider>
  );
}

/**
 * Show a view. With `finished`, `mount` holds the HTML of this view from the site build, which has
 * the default icons. Preact takes over its elements, so focus and scroll position stay.
 */
export function show(
  mount: HTMLElement,
  view: ComponentType,
  icons: string,
  finished: boolean,
): void {
  if (finished) hydrate(tree(view, DEFAULT_ICON_LIBRARY), mount);
  if (!finished || icons !== DEFAULT_ICON_LIBRARY) render(tree(view, icons), mount);
}

import { type ComponentType, hydrate, render, type VNode } from 'preact';
import { ICON_SETS, IconProvider } from '@netscript/fresh-ui/primitives';
import { ChartProvider } from '@netscript/charts';
import {
  type ChartChoices,
  type ChartSettings,
  chartSettings,
} from '../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import { DEFAULT_ICON_LIBRARY } from './catalog.ts';

/**
 * A screen or a component example with one icon set and the charts of a theme. The choices of the
 * reader stand over the ones of the theme. The site build renders the same tree.
 */
export function tree(
  View: ComponentType,
  icons: string,
  charts?: ChartSettings,
  settings: ChartChoices = {},
): VNode {
  const iconSet = ICON_SETS[icons as keyof typeof ICON_SETS] ?? ICON_SETS[DEFAULT_ICON_LIBRARY];
  const own = chartSettings(settings);
  return (
    <IconProvider iconSet={iconSet}>
      <ChartProvider settings={{ ...charts, ...own, forms: { ...charts?.forms, ...own.forms } }}>
        <View />
      </ChartProvider>
    </IconProvider>
  );
}

/**
 * Show a view. With `finished`, `mount` holds the HTML of this view from the site build, which has
 * the default icons and these charts. Preact takes over its elements, so focus and scroll position
 * stay.
 */
export function show(
  mount: HTMLElement,
  view: ComponentType,
  icons: string,
  finished: ChartSettings | undefined,
  charts: ChartSettings | undefined,
  settings: ChartChoices,
): void {
  if (finished) hydrate(tree(view, DEFAULT_ICON_LIBRARY, finished), mount);
  if (
    finished !== charts || !finished || icons !== DEFAULT_ICON_LIBRARY ||
    Object.keys(settings).some((key) => key.startsWith('chart-'))
  ) render(tree(view, icons, charts, settings), mount);
}

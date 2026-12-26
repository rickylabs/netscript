/** The five groups of settings. The first screen needs only their names and what belongs to them. */
import type { ThemeSettingName } from '../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { FONT_SETTINGS } from '../font-choices.ts';
import { SHAPE_SETTINGS } from '../shape-choices.ts';

export type GroupName = 'color' | 'type' | 'shape' | 'components' | 'charts';

export interface Group {
  readonly id: GroupName;
  readonly title: string;
  /** This setting is open when somebody opens the group from the front. */
  readonly first?: string;
}

export const GROUPS: readonly Group[] = [
  { id: 'color', title: 'Color', first: 'primary' },
  { id: 'type', title: 'Type', first: 'pair' },
  { id: 'shape', title: 'Shape', first: 'corners' },
  { id: 'components', title: 'Components' },
  { id: 'charts', title: 'Charts' },
];

const COLORS: ReadonlySet<string> = new Set<ThemeSettingName>([
  'primary',
  'primary-dark',
  'gray',
  'tint',
  'ground',
  'sidebar',
  'topbar',
  'errors',
  'scheme',
]);

export function groupOf(name: string): GroupName {
  if (COLORS.has(name)) return 'color';
  if (name.startsWith('chart-')) return 'charts';
  if (FONT_SETTINGS.some((font) => font === name)) return 'type';
  return SHAPE_SETTINGS.some((shape) => shape === name) ? 'shape' : 'components';
}

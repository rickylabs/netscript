import type { ComponentType } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { PRESET_CHARTS } from '../../../packages/fresh-ui/src/tokens/domain/preset-charts.ts';
import { DEFAULT_ICON_LIBRARY, DEFAULT_PRESET, DEFAULT_SCREEN } from './catalog.ts';
import { tree } from './live.tsx';

// The site build runs this file with the import map of the copied components.
const { examples }: { examples: Record<string, ComponentType> } = await import(
  `./screens/${DEFAULT_SCREEN}.tsx`
);
await Deno.writeTextFile(
  Deno.args[0],
  renderToString(
    tree(examples[DEFAULT_SCREEN], DEFAULT_ICON_LIBRARY, PRESET_CHARTS[DEFAULT_PRESET]),
  ),
);

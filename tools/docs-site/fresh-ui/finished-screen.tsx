import type { ComponentType } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { DEFAULT_ICON_LIBRARY, DEFAULT_SCREEN } from './catalog.ts';
import { tree } from './live.tsx';

// The site build runs this file with the import map of the copied components.
const { examples }: { examples: Record<string, ComponentType> } = await import(
  `./screens/${DEFAULT_SCREEN}.tsx`
);
await Deno.writeTextFile(
  Deno.args[0],
  renderToString(tree(examples[DEFAULT_SCREEN], DEFAULT_ICON_LIBRARY)),
);

/** Files that load when somebody needs them. A server sometimes refuses one, so each asks twice. */
import { twice } from '../../../../apps/docs/landing/client/files.ts';
import { loadStylesheet } from '../preview-stylesheet.ts';
import { FRONT_FONTS, PAGE, type SettingFacts } from './facts.ts';

export interface Lazy<Module> {
  /** The module, once it is there. */
  readonly now?: Module;
  /** Load it once. After a failure the next call starts again. */
  get(): Promise<Module>;
}

export function lazy<Module>(load: () => Promise<Module>): Lazy<Module> {
  let now: Module | undefined;
  let loading: Promise<Module> | undefined;
  return {
    get now() {
      return now;
    },
    get() {
      if (!loading) {
        loading = twice(load).then((module) => now = module);
        loading.catch(() => loading = undefined);
      }
      return loading;
    },
  };
}

/** Measures and colors of every choice. The list and the editor in the app draw them. */
export const settingFacts: Lazy<SettingFacts> = lazy(async () => {
  const response = await fetch(new URL('../' + PAGE.settings, import.meta.url));
  if (!response.ok) throw new Error(`The settings did not load: ${response.status}.`);
  return await response.json();
});

/** The theme function of the CLI, with the check of the contrast. */
export const engine: Lazy<typeof import('../brand.ts')> = lazy(() => import('../brand.ts'));
/** Reads and writes theme codes, links and JSON. */
export const codec: Lazy<typeof import('../preset.ts')> = lazy(() => import('../preset.ts'));
/** Reads the codes from before the `ns2_` ones. */
export const earlierCodes: Lazy<
  typeof import('../../../../packages/cli/src/kernel/domain/ui/ui-preset.ts')
> = lazy(() => import('../../../../packages/cli/src/kernel/domain/ui/ui-preset.ts'));
export const shuffler: Lazy<typeof import('../builder-shuffle.ts')> = lazy(() =>
  import('../builder-shuffle.ts')
);

/** The sheet of the page stands in its body, and the ones of the list and the wall come after it. */
export const list: Lazy<typeof import('./list/list.tsx')> = lazy(async () => {
  const [module] = await Promise.all([
    import('./list/list.tsx'),
    settingFacts.get(),
    loadStylesheet('create/list.css', document.body),
  ]);
  return module;
});
export const wall: Lazy<typeof import('./wall/wall.tsx')> = lazy(async () => {
  const [module] = await Promise.all([
    import('./wall/wall.tsx'),
    loadStylesheet('create/wall.css', document.body),
  ]);
  return module;
});

/** Opens a new look or scheme as a circle. */
export const reveal: Lazy<typeof import('../../../../apps/docs/landing/client/reveal.ts')> = lazy(
  () => import('../../../../apps/docs/landing/client/reveal.ts'),
);

/** The name of every font, drawn in that font. */
export const fontNames = (): Promise<void> => loadStylesheet('../fonts/catalog/names.css');
/** The name of one font. Without it, the letters have the font of the page. */
export const fontName = async (id: string): Promise<void> => {
  if (!FRONT_FONTS.includes(id)) await loadStylesheet(`create/names/${id}.css`).catch(() => {});
};

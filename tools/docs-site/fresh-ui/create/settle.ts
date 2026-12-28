/** What the theme function and the codec say about a look: its colors, its stylesheet and its code. */
import { twice } from '../../../../apps/docs/landing/client/files.ts';
import { DEFAULT_ICON_LIBRARY } from '../catalog.ts';
import { loadSource, loadTheme } from './files.ts';
import { codec, engine } from './load.ts';
import { type Look, type Settled, styleOf, theme } from './state.ts';

const isEmpty = (values: object): boolean => !Object.keys(values).length;

/** A look that comes back, or that was prepared, has its answer already. */
const answers = new WeakMap<Look, Promise<Settled>>();

export function settle(look: Look): Promise<Settled> {
  let answer = answers.get(look);
  if (!answer) {
    answer = ask(look);
    answers.set(look, answer);
    const forget = (): void => void answers.delete(look);
    // Without its files, the next call asks again.
    answer.then(({ unknown }) => unknown && forget(), forget);
  }
  return answer;
}

/** Ask the theme function and the codec. Without the first, the code still keeps the settings. */
async function ask(look: Look): Promise<Settled> {
  const { icons = DEFAULT_ICON_LIBRARY, ...own } = look.settings;
  const style = styleOf(look);
  if (isEmpty(look.settings)) return { look, code: theme(look.theme).code };
  const [outcome, { writeChoice }] = await Promise.all([
    isEmpty(style) ? undefined : Promise.all([engine.get(), twice(() => loadSource(look.theme))])
      .then(([{ applyBrand }, source]) => applyBrand(source, look.theme, style))
      .catch(() => null),
    codec.get(),
  ]);
  const { code } = writeChoice(look.theme, { ...own, ...outcome?.settings, icons });
  return { look, code, ...(outcome ? { outcome } : { unknown: outcome === null }) };
}

/** Load the files of a look and ask about it, so that the app can show it at once. */
export async function prepareLook(look: Look): Promise<void> {
  void loadTheme(look.theme, [], 'low');
  // Nobody waits for it yet, so a file that does not come says nothing.
  const { outcome } = await settle(look).catch((): Partial<Settled> => ({}));
  void loadTheme(look.theme, outcome?.fontIds, 'low');
}

import { retiredChart } from '../retired-charts.ts';
import { uiContentHash, type UiLock } from '../../../domain/ui/ui-lock.ts';
import type { PathContainment } from '../../paths/path-containment.ts';
import type { UiResolvedItem } from './registry-client.ts';
import type { UiWritePlan } from './ui-write-plan.ts';

const THEME = 'registry:theme';

/** A theme item, or a base item from a URL that brings the token files of a theme. */
const isTheme = (item: UiLock['items'][string]): boolean =>
  item.type === THEME ||
  item.type === 'registry:base' && item.files.some((file) => file.managed);

/** The theme that a component brings along when the app has none. */
const SEED = 'theme-seed';

/** The one theme of an app: the recorded theme item with the generated token files. */
export function installedUiTheme(lock: UiLock | undefined): string | undefined {
  const themes = Object.entries(lock?.items ?? {}).filter(([, item]) =>
    isTheme(item) && item.files.some((file) => file.managed)
  ).map(([ref]) => ref);
  // Earlier versions could record the seed, or a theme from before, beside the theme of the app.
  return themes.filter((ref) => ref !== SEED).at(-1) ?? themes.at(-1);
}

/** The recorded items without the themes that the app no longer has. */
export function currentUiItems(lock: UiLock): readonly string[] {
  const theme = installedUiTheme(lock);
  return Object.keys(lock.items).filter((ref) =>
    !retiredChart(ref) && (!isTheme(lock.items[ref]) || ref === theme)
  );
}

/**
 * Resolve to the theme that the caller names, or else to the theme that the app already has.
 *
 * Every component depends on the seed theme, so without this step a component that is added later
 * would put a second theme beside the theme of the app.
 */
export function keepOneUiTheme(
  entries: readonly UiResolvedItem[],
  input: {
    readonly names: readonly string[];
    readonly theme?: string;
    readonly previous?: UiLock;
  },
): { readonly entries: readonly UiResolvedItem[]; readonly theme?: string } {
  const named = entries.filter((entry) =>
    entry.ref === input.theme || entry.item.type === THEME && input.names.includes(entry.ref)
  ).map((entry) => entry.ref);
  if (named.length > 1) {
    throw new Error(`An app has one theme. Name only one of: ${named.join(', ')}`);
  }
  const theme = named[0] ?? installedUiTheme(input.previous);
  if (!theme) return { entries };
  const obsolete = new Set(
    entries.filter((entry) => entry.item.type === THEME && entry.ref !== theme).map((entry) =>
      entry.ref
    ),
  );
  return {
    theme,
    entries: entries.filter((entry) => !obsolete.has(entry.ref)).map((entry) => ({
      ...entry,
      resolvedDependencies: entry.resolvedDependencies && [
        ...new Set(entry.resolvedDependencies.map((ref) => obsolete.has(ref) ? theme : ref)),
      ],
    })),
  };
}

/**
 * Take the documents and generated files of earlier themes out of the history.
 *
 * Their documents tell an agent to build in a look that the app no longer has, so unedited ones are
 * removed. An edited document, a document that another item also owns, and every other file of such
 * a theme stay in the app.
 */
export async function retireUiThemes(input: {
  readonly lock: UiLock;
  readonly theme: string;
  /** Themes that this install writes, which are never retired. */
  readonly entries: readonly UiResolvedItem[];
  readonly plan: UiWritePlan;
  readonly project: PathContainment;
}): Promise<void> {
  const { lock, theme, entries, plan, project } = input;
  for (const [ref, item] of Object.entries(lock.items)) {
    if (!isTheme(item) || ref === theme || entries.some((entry) => entry.ref === ref)) continue;
    for (const dependent of Object.values(lock.items)) {
      dependent.registryDependencies = [
        ...new Set(dependent.registryDependencies.map((name) => name === ref ? theme : name)),
      ];
    }
    const files = [];
    for (const file of item.files) {
      if (file.managed) continue;
      if (!file.target.startsWith('.agents/skills/fresh-ui-theme-')) {
        files.push(file);
        continue;
      }
      const shared = Object.entries(lock.items).some(([other, { files }]) =>
        other !== ref && files.some((copy) => copy.target === file.target)
      );
      const { path } = await project.resolve(file.target);
      if (
        !shared && await plan.fs.exists(path) &&
        await uiContentHash(await plan.fs.readFile(path)) === file.hash
      ) await plan.fs.remove(path);
    }
    item.files = files;
    if (files.length === 0) delete lock.items[ref];
  }
}

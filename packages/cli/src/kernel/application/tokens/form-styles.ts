import { type ComponentForms, FORM_NAMES } from '@netscript/fresh-ui/token-config';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { PathContainment } from '../paths/path-containment.ts';
import { APP_CUSTOM_STYLES_MARKER } from '../ui/registry-styles.ts';

const START = '/* netscript:component-forms */';
const END = '/* /netscript:component-forms */';

/** Keep the selected sheets after all imports and before the app's overrides.
 * The registry keeps this entire tail when adding components or changing style.
 */
export async function syncFormStyles(
  project: PathContainment,
  fs: FileSystemPort,
  assets: string,
  forms: ComponentForms,
): Promise<boolean> {
  const { path } = await project.resolve(`${assets}/styles.css`);
  const css = await fs.exists(path) ? await fs.readFile(path) : '';
  const start = css.indexOf(START);
  const end = css.indexOf(END);
  if (
    (start < 0) !== (end < 0) || end < start ||
    css.lastIndexOf(START) !== start || css.lastIndexOf(END) !== end
  ) {
    throw new Error(`Malformed component form markers in ${assets}/styles.css.`);
  }
  const before = start === -1
    ? css
    : css.slice(0, start) + css.slice(end + END.length).replace(/^\r?\n/, '');
  let next = before;
  if (Object.keys(forms).length) {
    const { FRESH_UI_REGISTRY_CONTENT } = await import('@netscript/fresh-ui/registry');
    // Match the canonical order of the preview bundle, including combinations such as
    // a focus ring on a button inside a notice.
    const sheets = FORM_NAMES.toSorted().flatMap((name) => {
      const value = forms[name];
      if (!value) return [];
      const source = `registry/forms/${name}/${value}.css`;
      const sheet = FRESH_UI_REGISTRY_CONTENT[source];
      if (!sheet) throw new Error(`Missing component form ${source}`);
      return [sheet];
    });
    const marker = before.indexOf(APP_CUSTOM_STYLES_MARKER);
    const cut = marker < 0 ? before.length : marker + APP_CUSTOM_STYLES_MARKER.length;
    const newline = before.slice(cut).match(/^\r?\n/)?.[0] ?? '';
    const head = before.slice(0, cut + newline.length);
    next = head + (head && !head.endsWith('\n') ? '\n' : '') +
      [START, ...sheets, END, ''].join('\n') + before.slice(head.length);
  }
  if (next === css) return false;
  await fs.writeFile(path, next);
  return true;
}

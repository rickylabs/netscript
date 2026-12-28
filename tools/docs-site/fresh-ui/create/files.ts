/** The files of a theme. The page asks for them together, and the app finds them in the cache. */
const ROOT = new URL('../', import.meta.url);
const files = new Map<string, Promise<unknown>>();

/** Load a file once. After a failure the next call asks again. */
function loadFile<Content>(
  path: string,
  read: (response: Response) => Promise<Content>,
  priority: RequestPriority = 'auto',
): Promise<Content> {
  let file = files.get(path) as Promise<Content> | undefined;
  if (!file) {
    file = fetch(new URL(path, ROOT), { priority }).then((response) => {
      if (!response.ok) throw new Error(`${path} did not load: ${response.status}.`);
      return read(response);
    });
    files.set(path, file);
    file.catch(() => files.delete(path));
  }
  return file;
}

/** The editor and the app read the same small catalogs with the same retry policy. */
export const loadJson = <T>(path: string): Promise<T> =>
  loadFile(path, (response) => response.json());

/** The cache has a file only after its last byte. */
const cached = async (response: Response): Promise<void> => void await response.arrayBuffer();

/** The stylesheet that an app of this theme starts with. The theme function puts own values into it. */
export const loadSource = (theme: string, priority?: RequestPriority): Promise<string> =>
  loadFile(`presets/${theme}.source.txt`, (response) => response.text(), priority);

/** What the app needs to show a theme, with the fonts that a visitor has chosen. */
export async function loadTheme(
  theme: string,
  fonts: readonly string[] = [],
  priority?: RequestPriority,
): Promise<void> {
  const paths = [
    `presets/${theme}.css`,
    `../fonts/themes/${theme}.css`,
    ...fonts.map((id) => `../fonts/catalog/${id}.css`),
  ];
  // The app goes on without a file that does not come, and says so itself.
  await Promise.allSettled(paths.map((path) => loadFile(path, cached, priority)));
}

/** The forms of the components, for the first look that has one. */
export const loadForms = (): Promise<void> => loadFile('forms.css', cached, 'low').catch(() => {});

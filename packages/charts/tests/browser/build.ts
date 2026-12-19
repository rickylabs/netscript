/**
 * Build the browser pages into a folder: the script, and the stylesheet as Vite writes it for an
 * app. The minifier of Vite changes selectors, so the tests must see its result.
 */
import { SHEETS, stylesheetModule } from '../../scripts/build-styles.ts';
import { fromFileUrl, join } from '@std/path';
import { build } from 'vite';

const here = fromFileUrl(new URL('.', import.meta.url));
const theme = fromFileUrl(new URL('../../../fresh-ui/registry/theme/', import.meta.url));

/** Bundle the script for the browser. */
async function bundleScript(output: string): Promise<void> {
  const { success, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ['bundle', '--platform=browser', `--output=${join(output, 'client.js')}`, 'client.tsx'],
    cwd: here,
  }).output();
  if (!success) throw new Error(new TextDecoder().decode(stderr));
}

/** Let Vite write the stylesheet with the targets that an app has. */
async function buildStyles(output: string): Promise<void> {
  const sheets = await Promise.all(Object.keys(SHEETS).map(stylesheetText));
  const sources = [
    await Deno.readTextFile(join(theme, 'tokens.css')),
    await Deno.readTextFile(join(here, 'page.css')),
    // Vite loads the files in another order in development than in a build.
    ...sheets.reverse(),
  ];
  const source = join(output, 'source.css');
  await Deno.writeTextFile(source, sources.join('\n').replace(/@import\s+[^;]+;/g, ''));
  await build({
    configFile: false,
    logLevel: 'error',
    root: output,
    build: {
      outDir: 'styles',
      rolldownOptions: { input: source, output: { assetFileNames: 'page.css' } },
    },
  });
}

/** The CSS inside of a generated module. */
async function stylesheetText(name: string): Promise<string> {
  const module = await stylesheetModule(name);
  return module.slice(module.indexOf('`') + 1, module.lastIndexOf('`')).replace(
    /\\([\\`$])/g,
    '$1',
  );
}

const output = Deno.args[0];
if (!output) throw new Error('Name the folder for the pages: build.ts <folder>.');
await Deno.mkdir(output, { recursive: true });
await Promise.all([bundleScript(output), buildStyles(await Deno.realPath(output))]);

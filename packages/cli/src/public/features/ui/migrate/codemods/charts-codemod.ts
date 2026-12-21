import { netscriptJsrSpecifier } from '../../../../../kernel/constants/jsr-specifiers.ts';
import { UI_CONFIG_FILE, UI_DEFAULT_ALIASES } from '../../../../../kernel/domain/ui/ui-config.ts';
import { type AppCodemod, DENO_CONFIG } from './app-codemod.ts';
import { rewriteCharts } from './charts-source.ts';
import { JsonConfig } from './json-config.ts';
import { rewriteSources } from './rewrite-sources.ts';

/** Add the package once, leaving the old copies and imports needed by manual cases in place. */
export const chartsCodemod: AppCodemod = {
  name: 'charts',
  migrate(app) {
    const notes: string[] = [];
    const workspace = new Map<string, string>();
    const files = new Map<string, string>();
    const diagnostics: string[] = [];
    let path = UI_CONFIG_FILE;
    try {
      const config = new JsonConfig(app.files.get(path) ?? '{}');
      const alias = config.section('aliases').ui;
      const ui = typeof alias === 'string'
        ? alias.replace(/^\.\//, '').replace(/\/$/, '')
        : UI_DEFAULT_ALIASES.ui;
      const configs = [];
      for (const [sources, changes] of [[app.files, files], [app.workspace, workspace]] as const) {
        const name = [...sources.keys()].find((key) => DENO_CONFIG.test(key));
        if (!name) continue;
        path = changes === workspace ? 'workspace ' + name : name;
        configs.push({ name, changes, json: new JsonConfig(sources.get(name)!) });
      }
      if (!configs.length) {
        diagnostics.push('Add a deno.json or deno.jsonc file to the app or workspace.');
      } else if (!configs.some(({ json }) => '@netscript/charts' in json.section('imports'))) {
        const target = configs.at(-1)!;
        if (target.json.value.importMap) {
          diagnostics.push(
            `${target.name}: move the external import map into "imports" before migrating charts.`,
          );
        } else {
          target.json.set(['imports', '@netscript/charts'], netscriptJsrSpecifier('charts'));
          target.changes.set(target.name, target.json.text);
        }
      }
      const sources = rewriteSources(
        new Map([...app.files].filter(([name]) => !name.startsWith(ui + '/'))),
        /chart-block|\bChart(?:Block)?\b|\bDonut\b|\/donut\.|\/chart\./,
        (file, edits) => rewriteCharts(file, edits, ui, notes),
      );
      for (const [name, text] of sources.files) files.set(name, text);
      diagnostics.push(...sources.diagnostics);
    } catch (error) {
      diagnostics.push(`${path}: ${error instanceof Error ? error.message : error}.`);
    }
    return { files, workspace, diagnostics, notes };
  },
};

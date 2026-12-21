import { netscriptJsrSpecifier } from '../../../../../kernel/constants/jsr-specifiers.ts';
import { UI_CONFIG_FILE, UI_DEFAULT_ALIASES } from '../../../../../kernel/domain/ui/ui-config.ts';
import { type AppCodemod, DENO_CONFIG } from './app-codemod.ts';
import { rewriteCharts } from './charts-source.ts';
import { JsonConfig } from './json-config.ts';
import { rewriteSources } from './rewrite-sources.ts';

/** Match the release policy of a scaffold that already exempts Fresh from the age window. */
function includeChartsRelease(config: JsonConfig): void {
  const exclude = config.section('minimumDependencyAge').exclude;
  const charts = 'jsr:@netscript/charts'; // jsr-versionless-ok: Deno age exclusions use package identities.
  const fresh = 'jsr:@netscript/fresh'; // jsr-versionless-ok: Deno age exclusions use package identities.
  if (
    Array.isArray(exclude) && !exclude.includes(charts) &&
    (exclude.includes(fresh) || exclude.includes(fresh + '-ui'))
  ) {
    config.set(['minimumDependencyAge', 'exclude', -1], charts);
  }
}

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
        const before = sources.get(name)!;
        configs.push({ name, changes, before, json: new JsonConfig(before) });
      }
      // Prefer the selected app. A shared root pin still wins over adding a second version.
      const target = configs[0];
      const key = '@netscript/charts';
      const pinned = configs.find(({ json }) => key in json.section('imports'));
      if (!target) {
        diagnostics.push('Add a deno.json or deno.jsonc file to the app or workspace.');
      } else if (!pinned && target.json.value.importMap) {
        diagnostics.push(
          `${target.name}: move the external import map into "imports" before migrating charts.`,
        );
      } else {
        const specifier = pinned
          ? pinned.json.section('imports')[key]
          : netscriptJsrSpecifier('charts');
        if (!pinned) target.json.set(['imports', key], specifier);
        for (const { name, changes, before, json } of configs) {
          if (
            typeof specifier === 'string' && /^jsr:\/?@netscript\/charts(?:@|\/|$)/.test(specifier)
          ) {
            includeChartsRelease(json);
          }
          if (json.text !== before) changes.set(name, json.text);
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

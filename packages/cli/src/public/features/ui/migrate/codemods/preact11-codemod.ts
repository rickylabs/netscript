import {
  type AppCodemod,
  type AppCodemodResult,
  type AppSnapshot,
  DENO_CONFIG,
} from './app-codemod.ts';
import { PREACT_PINS, raiseNpmPins } from './dependency-pins.ts';
import { JsonConfig } from './json-config.ts';
import { PREACT11_RELEVANT, rewritePreact11Source } from './preact11-source.ts';
import { rewriteSources } from './rewrite-sources.ts';

/** Move app-owned components, islands, routes and dependency pins from Preact 10 to 11. */
export const preact11Codemod: AppCodemod = {
  name: 'preact11',
  migrate(app: AppSnapshot): AppCodemodResult {
    const { files, diagnostics } = rewriteSources(
      app.files,
      PREACT11_RELEVANT,
      rewritePreact11Source,
    );
    const workspace = new Map<string, string>();
    for (const [sources, changed] of [[app.files, files], [app.workspace, workspace]] as const) {
      for (const [path, text] of sources) {
        if (!DENO_CONFIG.test(path) && path !== 'package.json') continue;
        const label = sources === app.workspace ? `workspace ${path}` : path;
        try {
          const config = new JsonConfig(text);
          diagnostics.push(...raiseNpmPins(config, label, PREACT_PINS));
          if (config.text !== text) changed.set(path, config.text);
        } catch (error) {
          diagnostics.push(`${label}: ${error instanceof Error ? error.message : error}.`);
        }
      }
    }
    return { files, workspace, diagnostics, notes: [] };
  },
};

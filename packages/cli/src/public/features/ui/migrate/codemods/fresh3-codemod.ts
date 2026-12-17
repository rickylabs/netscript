import {
  type AppCodemod,
  type AppCodemodResult,
  type AppSnapshot,
  DENO_CONFIG,
} from './app-codemod.ts';
import { isOlder, PREACT_PINS, raiseNpmPins } from './dependency-pins.ts';
import {
  type Fresh3Target,
  migrateAppConfig,
  migrateGitignore,
  migrateWorkspaceConfig,
} from './fresh3-config.ts';
import {
  exportsLegacyHandler,
  FRESH3_RELEVANT,
  isRouteModule,
  rewriteFresh3Source,
} from './fresh3-source.ts';
import { rewriteViteConfig, VITE_CONFIG } from './fresh3-vite.ts';
import { asObject, JsonConfig } from './json-config.ts';
import { rewriteSources } from './rewrite-sources.ts';
import { scanSource } from './source-scan.ts';

/** Generated preflight at the app root. Its contents belong to the CLI. */
export const CLOSURE_VERIFIER = '.netscript/verify-dependency-closure.ts';

const ERROR_PAGE = /^routes\/(?:.*\/)?_(?:404|500|error)\.[jt]sx?$/;

/** Create the Fresh 2 to Fresh 3 migration for the app settings this CLI generates. */
export function createFresh3Codemod(target: Fresh3Target): AppCodemod {
  return {
    name: 'fresh3',
    migrate(app: AppSnapshot): AppCodemodResult {
      const routes = legacyRoutes(app.files);
      const { files, diagnostics } = rewriteSources(
        app.files,
        FRESH3_RELEVANT,
        (path, edits) => {
          if (VITE_CONFIG.test(path)) rewriteViteConfig(edits);
          else rewriteFresh3Source(path, edits, routes);
        },
      );
      for (const path of app.files.keys()) {
        if (ERROR_PAGE.test(path)) {
          diagnostics.push(
            `${path}: Fresh 3 does not load this page; render errors from routes/_middleware.ts, then remove it.`,
          );
        }
      }
      const verifier = app.files.get(CLOSURE_VERIFIER);
      if (verifier !== undefined && verifier !== target.closureVerifier) {
        files.set(CLOSURE_VERIFIER, target.closureVerifier);
      }
      const workspace = new Map<string, string>();
      const notes: string[] = [];
      edit(app.files, files, '', diagnostics, (config, path) => {
        diagnostics.push(...migrateAppConfig(config, path, target));
        const vite = { vite: String(asObject(target.appConfig.imports).vite).slice(9) };
        diagnostics.push(...raiseNpmPins(config, path, vite));
        if (pinsOldPreact(config)) {
          notes.push(
            `${path}: Fresh 3 needs Preact 11; also run \`netscript ui:migrate preact11\`.`,
          );
        }
      });
      edit(app.workspace, workspace, 'workspace ', diagnostics, migrateWorkspaceConfig);
      for (const [source, changed] of [[app.files, files], [app.workspace, workspace]] as const) {
        const ignore = source.get('.gitignore');
        if (ignore === undefined) continue;
        const next = migrateGitignore(ignore);
        if (next !== ignore) changed.set('.gitignore', next);
      }
      return { files, workspace, diagnostics, notes };
    },
  };
}

function edit(
  sources: ReadonlyMap<string, string>,
  changed: Map<string, string>,
  label: string,
  diagnostics: string[],
  update: (config: JsonConfig, path: string) => void,
): void {
  for (const [path, text] of sources) {
    if (!DENO_CONFIG.test(path)) continue;
    try {
      const config = new JsonConfig(text);
      update(config, label + path);
      if (config.text !== text) changed.set(path, config.text);
    } catch (error) {
      diagnostics.push(`${label}${path}: ${error instanceof Error ? error.message : error}.`);
    }
  }
}

function pinsOldPreact(config: JsonConfig): boolean {
  const pin = config.section('imports').preact;
  const version = typeof pin === 'string' ? /^npm:\/?preact@([^/]+)/.exec(pin)?.[1] : undefined;
  return version !== undefined && isOlder(version, PREACT_PINS.preact) === true;
}

/** Routes must be known before any file is rewritten, so importing modules follow the rename. */
function legacyRoutes(files: ReadonlyMap<string, string>): ReadonlySet<string> {
  const routes = new Set<string>();
  for (const [path, source] of files) {
    if (!isRouteModule(path) || !/\bhandler\b/.test(source)) continue;
    try {
      if (exportsLegacyHandler(scanSource(source, /\.[jt]sx$/.test(path)).code)) routes.add(path);
    } catch {
      // The rewrite pass scans the same file and reports the reason.
    }
  }
  return routes;
}

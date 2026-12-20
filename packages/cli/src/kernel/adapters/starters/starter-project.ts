import { dirname, join } from '@std/path';
import { installUiRegistryItems } from '../../application/ui/registry.ts';
import type { TemplateKey } from '../../assets/manifest.ts';
import { JSR_SPECIFIERS, netscriptJsrSpecifier } from '../../constants/jsr-specifiers.ts';
import type { ScaffoldResult } from '../../domain/core-types.ts';
import type { ValidatedInitOptions } from '../../domain/scaffold/scaffold-options.ts';
import type { Starter } from '../../domain/scaffold/starters.ts';
import { UI_DEFAULT_THEME } from '../../domain/ui/ui-config.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { ScaffolderPort } from '../../ports/template-port.ts';
import { renderTemplateAssetSync } from '../templates/template-asset.ts';

/** Ports that a starter uses to read and write the generated workspace. */
export interface StarterWriterPorts {
  /** File and directory writer for scaffold operations. */
  readonly scaffolder: ScaffolderPort;
  /** Filesystem that holds the files of the ordinary scaffold phases. */
  readonly fs: FileSystemPort;
}

/** The project that the ordinary scaffold has written, open for the changes of a starter. */
export interface StarterProject {
  /** The folder of the web app, from the root of the project. */
  readonly app: string;
  read(path: string): Promise<string>;
  write(path: string, source: string): Promise<void>;
  patch(path: string, change: (source: string) => string): Promise<void>;
  remove(paths: readonly string[]): Promise<void>;
  /** Write files from templates. */
  render(
    files: readonly (readonly [path: string, template: TemplateKey])[],
    variables: Readonly<Record<string, string>>,
  ): Promise<void>;
  /** Add components of the registry. With a name, `components/ui/mod.ts` exports the component. */
  addComponents(components: readonly (readonly [file: string, name?: string])[]): Promise<void>;
  /** Write the list of routes, after all pages are there. */
  finish(): Promise<ScaffoldResult>;
}

export function openStarterProject(
  { scaffolder, fs }: StarterWriterPorts,
  options: ValidatedInitOptions,
): StarterProject {
  const start = performance.now();
  const filesCreated: string[] = [];
  const root = options.targetPath;
  const app = `apps/${options.appName}`;
  const project: StarterProject = {
    app,
    read: (path) => fs.readFile(join(root, path)),
    async write(path, source) {
      const absolute = join(root, path);
      await scaffolder.createDir(dirname(absolute));
      await scaffolder.writeFile(absolute, source, true);
      filesCreated.push(absolute);
    },
    async patch(path, change) {
      await project.write(path, change(await project.read(path)));
    },
    async remove(paths) {
      for (const path of paths) await fs.remove(join(root, path));
    },
    async render(files, variables) {
      for (const [path, template] of files) {
        await project.write(path, renderTemplateAssetSync(template, variables));
      }
    },
    async addComponents(components) {
      const { copiedFiles } = await installUiRegistryItems({
        projectRoot: join(root, app),
        names: components.map(([file]) => file),
        overwrite: false,
        theme: UI_DEFAULT_THEME,
      }, { fs });
      filesCreated.push(...copiedFiles);
      await project.patch(`${app}/components/ui/mod.ts`, (source) =>
        source +
        components.map(([file, name]) => name ? `export { ${name} } from './${file}.tsx';\n` : '')
          .join(''));
    },
    async finish() {
      if (!options.dryRun) {
        // Load Vite tooling only when writing this starter, preserving ordinary CLI permissions.
        const { writeFreshRouteManifestSync } = await import('../scaffold/fresh-route-manifest.ts');
        writeFreshRouteManifestSync(join(root, app));
      }
      return {
        filesCreated,
        filesSkipped: [],
        directoriesCreated: [],
        totalOperations: filesCreated.length,
        durationMs: performance.now() - start,
      };
    },
  };
  return project;
}

/** Add imports, the setup task and a task for the CLI to the `deno.json` of the project. */
export function starterConfiguration(
  source: string,
  options: ValidatedInitOptions,
  imports: Readonly<Record<string, string>>,
): string {
  const config = JSON.parse(source);
  Object.assign(config.imports, { '@std/assert': 'jsr:@std/assert@^1' }, imports);
  // Local projects resolve the workspace package, including its chart subpaths.
  if (options.importMode !== 'local') {
    config.imports['@netscript/charts'] = JSR_SPECIFIERS.charts;
  }
  config.tasks.setup = 'deno run -A --unstable-kv starter/setup.ts';
  config.tasks.netscript = options.importMode === 'local'
    ? 'deno run -A packages/cli/bin/netscript-dev.ts'
    : `deno run -A ${netscriptJsrSpecifier('cli')}`;
  return JSON.stringify(config, null, 2) + '\n';
}

/** The variables that the shared files of the starters use. */
export const starterVariables = (
  options: ValidatedInitOptions,
  starter: Starter,
): Record<string, string> => ({
  appName: options.appName,
  projectName: options.name,
  serviceName: starter.service.name,
  brandName: starter.brand,
  dbEngine: options.dbEngine,
  servicePort: String(options.servicePort),
  authProvider: options.dbEngine === 'postgres' ? 'postgresql' : 'sqlite',
});

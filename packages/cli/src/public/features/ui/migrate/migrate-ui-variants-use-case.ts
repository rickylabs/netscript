import { basename, join, relative, resolve } from '@std/path';
import { UseCase } from '../../../../kernel/application/abstracts/use-case.ts';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';
import type { GeneratedSourceFormatterPort } from '../../../../kernel/ports/generated-source-formatter-port.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import { NETSCRIPT_RELEASE_VERSION } from '../../../../kernel/constants/jsr-specifiers.ts';
import { resolveNetScriptImports } from '../../../../kernel/adapters/scaffold/import-resolver.ts';
import { generateAppDenoJson } from '../../../../kernel/adapters/templates/app/generate-app-deno-json.ts';
import { generateDependencyClosureVerifier } from '../../../../kernel/templates/workspace/dependency-closure-verifier.ts';
import type { AppCodemod, AppSnapshot } from './codemods/app-codemod.ts';
import { chartsCodemod } from './codemods/charts-codemod.ts';
import { CLOSURE_VERIFIER, createFresh3Codemod } from './codemods/fresh3-codemod.ts';
import type { Fresh3Target } from './codemods/fresh3-config.ts';
import type { JsonObject } from './codemods/json-config.ts';
import { preact11Codemod } from './codemods/preact11-codemod.ts';
import { migrateVariantCss } from './migrate-css.ts';
import { hasVariantSourceMigration, migrateVariantSource } from './migrate-source.ts';
import type { VariantFileChange, VariantMigrationReport } from './variant-migration-contract.ts';

/** Inputs for the bounded app-copy migration. */
export interface MigrateUiVariantsInput {
  readonly appRoot: string;
  readonly dryRun?: boolean;
}

/** Inputs for an app-wide component or runtime migration. */
export interface MigrateUiAppInput {
  readonly appRoot: string;
  readonly codemod: AppCodemod;
  readonly dryRun?: boolean;
}

/** Result of an app-wide codemod run, including non-blocking follow-up notes. */
export interface AppMigrationReport extends VariantMigrationReport {
  readonly notes: readonly string[];
}

// Do not visit dependency copies, generated outputs, VCS data or symlink targets.
const EXCLUDED = new Set([
  '.git',
  '.deno',
  'node_modules',
  '_fresh',
  '.fresh',
  '.nitro',
  '.output',
  'dist',
  'coverage',
  'packages',
  '.agents',
  '.llm',
  '.divybot',
]);

const APP_MIGRATION_FILE = /\.(?:[cm]?[jt]sx?|jsonc?)$/;
const WORKSPACE_FILES = ['deno.json', 'deno.jsonc', 'package.json', '.gitignore'] as const;

async function formatChanges(
  changes: VariantFileChange[],
  formatter?: GeneratedSourceFormatterPort,
): Promise<void> {
  if (!formatter) return;
  const formattable = changes
    .map((change, index) => ({ change, index }))
    .filter(({ change }) => APP_MIGRATION_FILE.test(change.path) || change.path.endsWith('.css'));
  for (let start = 0; start < formattable.length; start += 128) {
    const batch = formattable.slice(start, start + 128);
    const contents = await formatter.formatContents(
      batch.map(({ change }) => ({ targetPath: change.path, content: change.after })),
    );
    for (let i = 0; i < batch.length; i++) {
      const target = batch[i];
      changes[target.index] = { ...target.change, after: contents[i] };
    }
  }
}

async function commitChangesTransactionally(
  fs: FileSystemPort,
  appRoot: string,
  changes: readonly VariantFileChange[],
): Promise<void> {
  // Recheck all originals before starting the write phase, including edits made during preflight.
  for (const change of changes) {
    if (await fs.readFile(change.path) !== change.before) {
      throw new ScaffoldValidationError(
        'App changed during migration preflight; no files written. Retry.',
      );
    }
  }
  const written: VariantFileChange[] = [];
  try {
    for (const change of changes) {
      written.push(change);
      await fs.writeFile(change.path, change.after);
    }
  } catch (error) {
    const rollbackErrors: string[] = [];
    for (const change of written.reverse()) {
      try {
        await fs.writeFile(change.path, change.before);
      } catch {
        rollbackErrors.push(relative(appRoot, change.path));
      }
    }
    if (rollbackErrors.length) {
      throw new Error(
        `Migration write failed; restore these files from version control: ${
          rollbackErrors.join(', ')
        }`,
        { cause: error },
      );
    }
    throw error;
  }
}

/** Build the authoritative Fresh 3 migration target from this CLI's own scaffold generators. */
export function createFresh3Target(): Fresh3Target {
  const baseConfig = JSON.parse(
    generateAppDenoJson({ projectName: 'app', appName: 'web', importMode: 'jsr' }),
  ) as JsonObject;
  const jsrImports = resolveNetScriptImports('jsr');
  const runtimeBase = jsrImports['@netscript/fresh-runtime'];
  const appImports = (baseConfig.imports ?? {}) as Record<string, unknown>;
  const appConfig: JsonObject = {
    ...baseConfig,
    imports: {
      ...appImports,
      '@netscript/fresh/server': jsrImports['@netscript/fresh/server'],
      '@netscript/fresh/vite': jsrImports['@netscript/fresh/vite'],
      '@netscript/fresh-runtime/types': `${runtimeBase}/types`,
      '@netscript/fresh-runtime/errors': `${runtimeBase}/errors`,
    },
  };
  return {
    appConfig,
    version: NETSCRIPT_RELEASE_VERSION,
    localImports(base: string): Readonly<Record<string, string>> {
      const normalized = base.replace(/\/+$/, '');
      const prefix = normalized === '' || normalized === '.' ? './' : `${normalized}/`;
      return {
        ...resolveNetScriptImports('local', normalized || '.'),
        '@netscript/fresh-runtime/types':
          `${prefix}packages/fresh-runtime/src/entrypoints/types.ts`,
        '@netscript/fresh-runtime/errors':
          `${prefix}packages/fresh-runtime/src/entrypoints/errors.ts`,
      };
    },
    closureVerifier: generateDependencyClosureVerifier(),
  };
}

/** Return the built-in codemod for a `ui:migrate` subcommand. */
export function createBuiltInAppCodemod(kind: 'preact11' | 'fresh3' | 'charts'): AppCodemod {
  if (kind === 'charts') return chartsCodemod;
  return kind === 'preact11' ? preact11Codemod : createFresh3Codemod(createFresh3Target());
}

/** Preflight the whole app before any write, preserving user changes that need a manual merge. */
export class MigrateUiVariantsUseCase
  extends UseCase<MigrateUiVariantsInput, VariantMigrationReport> {
  readonly id = 'public.ui.migrate.variants';
  constructor(
    private readonly fs: FileSystemPort,
    private readonly formatter?: GeneratedSourceFormatterPort,
  ) {
    super();
  }

  async execute(input: MigrateUiVariantsInput): Promise<VariantMigrationReport> {
    const changes: VariantFileChange[] = [];
    const diagnostics: string[] = [];
    const visit = async (directory: string): Promise<void> => {
      const entries = (await this.fs.readDir(directory)).sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      for (const entry of entries) {
        if (!entry.isFile && !entry.isDirectory) continue;
        const path = join(directory, entry.name);
        if (entry.isDirectory && !EXCLUDED.has(entry.name)) await visit(path);
        if (!entry.isFile || !/\.(?:tsx|css)$/.test(entry.name)) continue;
        const before = await this.fs.readFile(path);
        if (
          !/\bns-[\w-]+/.test(before) &&
          (entry.name.endsWith('.css') || !hasVariantSourceMigration(entry.name, before))
        ) continue;
        const result = entry.name.endsWith('.css')
          ? migrateVariantCss(before)
          : migrateVariantSource(basename(path), before);
        diagnostics.push(
          ...result.diagnostics.map((message) => `${relative(input.appRoot, path)}: ${message}`),
        );
        if (before !== result.content) changes.push({ path, before, after: result.content });
      }
    };
    await visit(input.appRoot);
    if (diagnostics.length) {
      throw new ScaffoldValidationError(
        `Variant migration needs a manual merge; no files written.\n${diagnostics.join('\n')}`,
      );
    }
    await formatChanges(changes, this.formatter);
    if (!input.dryRun) {
      await commitChangesTransactionally(this.fs, input.appRoot, changes);
    }
    return {
      changed: changes.map((change) => relative(input.appRoot, change.path)),
      dryRun: input.dryRun ?? false,
    };
  }
}

/** Preflight and transactionally apply a component or runtime codemod across an app and workspace. */
export class MigrateUiAppUseCase extends UseCase<MigrateUiAppInput, AppMigrationReport> {
  readonly id = 'public.ui.migrate.app';
  constructor(
    private readonly fs: FileSystemPort,
    private readonly formatter?: GeneratedSourceFormatterPort,
  ) {
    super();
  }

  async execute(input: MigrateUiAppInput): Promise<AppMigrationReport> {
    const { snapshot, workspaceRoot } = await this.readSnapshot(input.appRoot);
    const result = input.codemod.migrate(snapshot);
    if (result.diagnostics.length) {
      throw new ScaffoldValidationError(
        `${input.codemod.name} migration needs manual changes; no files written.\n${
          result.diagnostics.join('\n')
        }`,
      );
    }
    const changes: VariantFileChange[] = [];
    for (
      const [relPath, after] of [...result.files.entries()].sort(([a], [b]) => a.localeCompare(b))
    ) {
      const before = snapshot.files.get(relPath);
      if (before !== undefined && before !== after) {
        changes.push({ path: join(input.appRoot, relPath), before, after });
      }
    }
    if (workspaceRoot) {
      for (
        const [name, after] of [...result.workspace.entries()].sort(([a], [b]) =>
          a.localeCompare(b)
        )
      ) {
        const before = snapshot.workspace.get(name);
        if (before !== undefined && before !== after) {
          changes.push({ path: join(workspaceRoot, name), before, after });
        }
      }
    }
    await formatChanges(changes, this.formatter);
    const actualChanges = changes.filter((change) => change.before !== change.after);
    if (!input.dryRun) {
      await commitChangesTransactionally(this.fs, input.appRoot, actualChanges);
    }
    return {
      changed: actualChanges.map((change) =>
        relative(input.appRoot, change.path).replaceAll('\\', '/')
      ),
      notes: result.notes,
      dryRun: input.dryRun ?? false,
    };
  }

  private async readSnapshot(
    appRoot: string,
  ): Promise<{ snapshot: AppSnapshot; workspaceRoot?: string }> {
    const files = new Map<string, string>();
    const visit = async (directory: string): Promise<void> => {
      const entries = (await this.fs.readDir(directory)).sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      for (const entry of entries) {
        if (!entry.isFile && !entry.isDirectory) continue;
        const path = join(directory, entry.name);
        const rel = relative(appRoot, path).replaceAll('\\', '/');
        if (entry.isDirectory) {
          if (!EXCLUDED.has(entry.name) && (!entry.name.startsWith('.') || rel === '.netscript')) {
            await visit(path);
          }
          continue;
        }
        if (
          entry.name === '.gitignore' || rel === CLOSURE_VERIFIER ||
          APP_MIGRATION_FILE.test(entry.name)
        ) {
          files.set(rel, await this.fs.readFile(path));
        }
      }
    };
    await visit(appRoot);
    const workspaceRoot = await this.findEnclosingWorkspaceRoot(appRoot);
    const workspace = new Map<string, string>();
    if (workspaceRoot) {
      for (const name of WORKSPACE_FILES) {
        const path = join(workspaceRoot, name);
        if (await this.fs.exists(path)) workspace.set(name, await this.fs.readFile(path));
      }
    }
    return { snapshot: { files, workspace }, workspaceRoot };
  }

  private async findEnclosingWorkspaceRoot(appRoot: string): Promise<string | undefined> {
    const candidate = resolve(appRoot, '../..');
    if (candidate === resolve(appRoot)) return undefined;
    if (!await this.fs.exists(join(candidate, 'apps'))) return undefined;
    for (const manifest of ['deno.json', 'deno.jsonc']) {
      if (await this.fs.exists(join(candidate, manifest))) return candidate;
    }
    return undefined;
  }
}

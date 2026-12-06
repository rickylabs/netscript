import type { PluginLogger } from '../domain/mod.ts';
import type { FrontendFramework } from './frontend-pointer.ts';

/**
 * Target frontend application where app-owned starter artifacts are emitted.
 *
 * `app` identifies the application directory relative to the workspace root
 * (for example `'.'` for a single-app workspace or `'apps/web'` for a
 * workspace member); `framework` names the frontend framework the target uses.
 */
export interface AppTarget {
  /** Workspace-relative application directory path (for example `'.'` or `'apps/web'`). */
  readonly app: string;
  /** Frontend framework targeted by emitted starter artifacts. */
  readonly framework: FrontendFramework;
}

/** Context supplied by the NetScript installer to a plugin-owned scaffolder. */
export interface ScaffolderContext {
  /** Absolute path to the target workspace root. */
  readonly workspaceRoot: string;
  /** Plugin-specific scaffold options passed by the installer. */
  readonly options: Readonly<Record<string, unknown>>;
  /** Whether the scaffolder must report planned changes without writing files. */
  readonly dryRun: boolean;
  /** Logger supplied by the host installer. */
  readonly logger: PluginLogger;
  /** Optional target frontend application for app-owned starter resources. */
  readonly target?: AppTarget;
}

/** Result returned by a plugin-owned scaffolder. */
export interface ScaffoldResult {
  /** Whether the scaffolder applied changes, planned changes, skipped work, or failed. */
  readonly status: 'applied' | 'planned' | 'skipped' | 'failed';
  /** Workspace-relative files created or planned by the scaffolder. */
  readonly createdFiles: readonly string[];
  /** Workspace-relative files modified or planned by the scaffolder. */
  readonly modifiedFiles: readonly string[];
  /** Whether database migration or schema files were added or planned. */
  readonly databaseMigrationsAdded: boolean;
  /** Optional first-party UI registry items required by the emitted userland surface. */
  readonly uiRegistryItems?: readonly string[];
  /**
   * Optional workspace-relative app-owned starter files whose local content drifted from the
   * generator output and were preserved without overwriting.
   */
  readonly driftedFiles?: readonly string[];
}

/** Entrypoint signature implemented by plugin-owned `./scaffold` exports. */
export type PluginScaffoldEntrypoint = (
  context: ScaffolderContext,
) => Promise<ScaffoldResult>;

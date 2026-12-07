/**
 * Shared contracts for transactional replace-set emission.
 *
 * Both the `app` frontend emitter and the `devtools` emitter execute staging, type-checking,
 * byte-identical skipping, two-rename directory swapping with crash recovery, and rollback
 * through this single contract surface.
 *
 * @module
 */

import type { ContributionIdentity } from '@netscript/devtools-core';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../../kernel/ports/process-port.ts';
import type {
  DeclaredFrontendPointer,
  FrontendPointerProblem,
  InstalledInstallerManifest,
} from '../../../../kernel/application/plugin/frontend-handshake.ts';
import type {
  FrontendModuleTarget,
  FrontendProbeResolution,
  ProbedFrontendModule,
  ResolveFrontendModule,
} from '../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import type { FrontendModuleProbeResult } from '../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';

/** One deterministic file belonging to a generated replace-set. */
export interface TransactionalFile {
  /** Relative path strictly inside the replace-set target directory, such as `'frontend.registry.ts'`. */
  readonly name: string;
  /** Complete UTF-8 content of the file. */
  readonly content: string;
}

/** Result of running `deno check` against the staged check entrypoint. */
export type ReplaceSetCheckResult =
  | { readonly ok: true }
  | {
    readonly ok: false;
    /** Raw exit code from `deno check`. */
    readonly exitCode: number;
    /** Combined human-readable diagnostic preserving the real `deno check` message. */
    readonly diagnostic: string;
    /** Raw stderr from `deno check`. */
    readonly stderr: string;
    /** Raw stdout from `deno check`. */
    readonly stdout: string;
  };

/** Input passed to the replace-set type-check runner. */
export interface ReplaceSetCheckInput {
  /** Resolved physical project root. */
  readonly projectRoot: string;
  /** Resolved staged directory holding all generated files. */
  readonly stagingDir: string;
  /** Absolute path to the staged `*.check.ts` file. */
  readonly checkFilePath: string;
  /** Optional project `deno.json` / `deno.jsonc` path proven inside `projectRoot`. */
  readonly configPath?: string;
  /** Deno binary used to execute `deno check`. */
  readonly denoCommand?: string;
}

/** Port that type-checks a staged `*.check.ts` module before atomic swap. */
export type ReplaceSetCheckRunner = (
  input: ReplaceSetCheckInput,
) => Promise<ReplaceSetCheckResult>;

/** Low-level atomic filesystem primitives used by the replace-set transaction. */
export interface ReplaceSetFileOps {
  /** Create a directory (optionally creating missing parents). */
  mkdir(path: string, recursive: boolean): Promise<void>;
  /** Write a brand-new UTF-8 file (`createNew: true`). */
  writeNewFile(path: string, content: string): Promise<void>;
  /** Read a file's raw bytes. */
  readBytes(path: string): Promise<Uint8Array>;
  /** Read direct children of a directory. */
  readDir(
    path: string,
  ): Promise<
    readonly {
      readonly name: string;
      readonly isFile: boolean;
      readonly isDirectory: boolean;
      readonly isSymlink: boolean;
    }[]
  >;
  /** Inspect a path without following a final symbolic link; returns `undefined` when absent. */
  lstat(
    path: string,
  ): Promise<
    | {
      readonly isFile: boolean;
      readonly isDirectory: boolean;
      readonly isSymlink: boolean;
      readonly mtimeMs?: number;
    }
    | undefined
  >;
  /** Atomically rename a file or directory. */
  rename(oldPath: string, newPath: string): Promise<void>;
  /** Remove a file or directory. */
  remove(path: string, recursive: boolean): Promise<void>;
}

/** Optional lifecycle hooks used by tests to observe or fault-inject exact transaction phases. */
export interface TransactionalReplaceSetHooks {
  /** Invoked after all staged files are written and before `deno check`. */
  readonly afterStageWrite?: (context: {
    readonly stagingDir: string;
    readonly targetDir: string;
    readonly files: readonly string[];
  }) => Promise<void> | void;
  /** Invoked after `deno check` succeeds and before byte comparison / swap. */
  readonly afterCheck?: (context: {
    readonly stagingDir: string;
    readonly checkFilePath: string;
  }) => Promise<void> | void;
  /** Invoked immediately before renaming staging into target. */
  readonly beforeSwap?: (context: {
    readonly stagingDir: string;
    readonly targetDir: string;
    readonly backupDir: string;
  }) => Promise<void> | void;
  /** Invoked immediately after moving live target to backup and before moving staging into target. */
  readonly afterBackupRename?: (context: {
    readonly stagingDir: string;
    readonly targetDir: string;
    readonly backupDir: string;
  }) => Promise<void> | void;
}

/** Input to {@link executeTransactionalReplaceSet}. */
export interface TransactionalReplaceSetRequest {
  /** Contribution family slug, such as `'app'` or `'devtools'`. */
  readonly family: string;
  /** Project root directory; every read, stage, swap, and removal must stay inside it. */
  readonly projectRoot: string;
  /** Project-relative destination directory owned exclusively by this replace-set. */
  readonly targetDir: string;
  /** Project-relative parent directory for staging; defaults to `'.netscript/generated/.staging'`. */
  readonly stagingParentDir?: string;
  /** Filename inside `files` that statically imports every referenced module for `deno check`. */
  readonly checkFileName: string;
  /** Complete deterministic set of files to stage, check, and commit together. */
  readonly files: readonly TransactionalFile[];
  /** When `true`, stage and type-check without swapping into `targetDir`. */
  readonly dryRun?: boolean;
}

/** Dependencies for {@link executeTransactionalReplaceSet}. */
export interface TransactionalReplaceSetDependencies {
  /** Filesystem port supplying `physicalPath` for shared path containment. */
  readonly fs: FileSystemPort;
  /** Process runner used by the default `deno check` runner. */
  readonly process?: ProcessPort;
  /** Optional custom `deno check` runner for tests. */
  readonly checkRunner?: ReplaceSetCheckRunner;
  /** Optional filesystem op overrides for swap-failure rollback tests. */
  readonly fileOps?: Partial<ReplaceSetFileOps>;
  /** Optional Deno executable path override. */
  readonly denoCommand?: string;
  /** Optional lifecycle hooks for crash and rollback testing. */
  readonly hooks?: TransactionalReplaceSetHooks;
}

/** Outcome of a transactional replace-set execution. */
export type TransactionalReplaceSetOutcome = 'written' | 'unchanged' | 'dry-run';

/** Result returned by {@link executeTransactionalReplaceSet}. */
export interface TransactionalReplaceSetResult {
  /** Contribution family slug. */
  readonly family: string;
  /** Normalized project-relative destination directory. */
  readonly targetDir: string;
  /** Sorted project-relative file paths in the replace-set. */
  readonly files: readonly string[];
  /** Normalized project-relative path of the `*.check.ts` file. */
  readonly checkFile: string;
  /** Whether live files were swapped, skipped as byte-identical, or checked in dry-run mode. */
  readonly outcome: TransactionalReplaceSetOutcome;
}

/** Raised when staged `deno check` rejects a replace-set; previous live files stay untouched. */
export class ReplaceSetTypeCheckError extends Error {
  /** Contribution family that failed type-checking. */
  readonly family: string;
  /** Project-relative check file path. */
  readonly checkFile: string;
  /** Raw exit code returned by `deno check`. */
  readonly exitCode: number;
  /** Raw diagnostic output returned by `deno check`. */
  readonly diagnostic: string;

  constructor(
    family: string,
    checkFile: string,
    exitCode: number,
    diagnostic: string,
  ) {
    super(
      `Transactional ${family} registry type-check failed for ${checkFile} (exit ${exitCode}):\n${diagnostic}`,
    );
    this.name = 'ReplaceSetTypeCheckError';
    this.family = family;
    this.checkFile = checkFile;
    this.exitCode = exitCode;
    this.diagnostic = diagnostic;
  }
}

/** Raised when atomic directory swap fails after backup; indicates whether rollback succeeded. */
export class ReplaceSetSwapError extends Error {
  /** Contribution family being swapped. */
  readonly family: string;
  /** Project-relative destination directory. */
  readonly targetDir: string;
  /** Whether the previous live directory was restored cleanly. */
  readonly rolledBack: boolean;

  constructor(
    family: string,
    targetDir: string,
    rolledBack: boolean,
    cause: unknown,
  ) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(
      rolledBack
        ? `Transactional ${family} registry swap failed for ${targetDir}; previous set restored: ${detail}`
        : `Transactional ${family} registry swap failed for ${targetDir} and rollback failed: ${detail}`,
      { cause },
    );
    this.name = 'ReplaceSetSwapError';
    this.family = family;
    this.targetDir = targetDir;
    this.rolledBack = rolledBack;
  }
}

/** Serialized envelopes discovered out-of-process for one installed plugin. */
export interface LoadedPluginEnvelopes {
  /** Host-assigned identity quartet (derived from the installation record, never from package name). */
  readonly identity: ContributionIdentity;
  /** Validated pointer and host installation record. */
  readonly declared: DeclaredFrontendPointer;
  /** Resolved module specifier of the plugin's `./frontend` entrypoint. */
  readonly entrypointSpecifier: string;
  /** Envelopes exported by the plugin's `./frontend` module. */
  readonly envelopes: readonly unknown[];
}

/** One module export missing from an installed plugin package's export map. */
export interface AttributedMissingExport {
  /** Host-assigned installation id. */
  readonly installationId: string;
  /** Host-assigned mount id. */
  readonly mountId: string;
  /** Published package name of the installation. */
  readonly packageName: string;
  /** Fully-qualified contribution or procedure id requesting the export. */
  readonly fullyQualifiedId: string;
  /** Requested module reference string. */
  readonly moduleRef: string;
  /** Human-readable explanation naming the missing export. */
  readonly message: string;
}

/** Outcome of loading all installed plugin frontend envelopes for a project. */
export interface DiscoveredFrontendEnvelopes {
  /** Loaded plugin envelopes, sorted deterministically by `installationId`. */
  readonly plugins: readonly LoadedPluginEnvelopes[];
  /** Manifest, pointer, or installation record problems. */
  readonly pointerProblems: readonly FrontendPointerProblem[];
  /** Out-of-process probe failures naming the installation and mount id. */
  readonly probeFailures: readonly {
    readonly installationId: string;
    readonly mountId: string;
    readonly packageName: string;
    readonly exportPath: string;
    readonly message: string;
  }[];
}

/** Ports used to discover installed manifests and probe plugin envelopes out of process. */
export interface EnvelopeDiscoveryDependencies {
  /** Filesystem port used for containment and manifest reads. */
  readonly fs: FileSystemPort;
  /** Process runner used for bounded out-of-process envelope probing. */
  readonly process: ProcessPort;
  /** Optional custom manifest reader for tests or contained doctor scans. */
  readonly readInstalledManifests?: (
    projectRoot: string,
  ) => Promise<readonly InstalledInstallerManifest[]>;
  /** Optional module resolver override for contract tests. */
  readonly resolveModule?: ResolveFrontendModule;
  /** Optional bounded probe override for contract tests. */
  readonly probeModule?: (
    projectRoot: string,
    target: FrontendModuleTarget,
  ) => Promise<FrontendModuleProbeResult>;
  /** Module resolution mode: `fetch` for generation, `cached-only` for read-only diagnostics. */
  readonly resolution?: FrontendProbeResolution;
  /** Optional execution timeout budget override in milliseconds. */
  readonly timeoutMs?: number;
  /** Optional maximum output bytes budget override per probe stream. */
  readonly maxOutputBytes?: number;
  /** Optional pre-probed frontend modules keyed by installation id to avoid probing twice. */
  readonly preloadedModules?: ReadonlyMap<string, ProbedFrontendModule>;
  /** Optional Deno executable path override. */
  readonly denoCommand?: string;
}

/** Summary returned by the CLI lifecycle hook regenerating app + devtools registries. */
export interface GenerateContributionRegistriesResult {
  /** App frontend replace-set outcome, when active or already present on disk. */
  readonly app?: TransactionalReplaceSetResult;
  /** DevTools replace-set outcome, when active or already present on disk. */
  readonly devtools?: TransactionalReplaceSetResult;
  /** Non-fatal emitter and policy warnings collected across active families. */
  readonly warnings: readonly string[];
}

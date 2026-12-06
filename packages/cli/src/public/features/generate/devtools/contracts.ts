/**
 * Contracts for the transactional DevTools contribution-registry emitter.
 *
 * @module
 */

import type {
  ContributionDiagnosis,
  ContributionIdentity,
  DevToolsHostDescriptor,
  DevToolsKind,
  DevToolsProcedureReference,
  ResolvedContribution,
} from '@netscript/devtools-core';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../../kernel/ports/process-port.ts';
import type { InstalledInstallerManifest } from '../../../../kernel/application/plugin/frontend-handshake.ts';
import type {
  AttributedMissingExport,
  LoadedPluginEnvelopes,
  ReplaceSetCheckRunner,
  ReplaceSetFileOps,
  TransactionalReplaceSetHooks,
  TransactionalReplaceSetResult,
} from '../replace-set/contracts.ts';

/** Default project-relative output directory for the DevTools replace-set (RFC 0005 §10). */
export const DEFAULT_DEVTOOLS_TARGET_DIR = '.netscript/generated/devtools' as const;

/** Default forced route base for DevTools mounts (RFC 0005 §6). */
export const DEFAULT_DEVTOOLS_ROUTE_BASE = '/_devtools' as const;

/** Fixed filenames emitted by every DevTools replace-set transaction (RFC 0005 §6 & §10). */
export const DEVTOOLS_FILENAMES = [
  'devtools.check.ts',
  'devtools.css',
  'devtools.diagnosis.json',
  'devtools.islands.ts',
  'devtools.registry.ts',
  'devtools.routes.ts',
] as const;

/** Host configuration for generating or diagnosing the DevTools replace-set. */
export interface DevToolsEmitterHostConfig {
  /** Optional host descriptor overrides; defaults to RFC 0005 v1 DevTools zones and family. */
  readonly descriptor?: Partial<DevToolsHostDescriptor>;
  /** Forced DevTools mount base (defaults to `'/_devtools'`); envelope `base` is always ignored. */
  readonly devtoolsBase?: string;
  /**
   * Resolution posture: `'emit'` (default) raises emission errors; `'diagnose'` collects all
   * diagnoses and missing exports without aborting on the first issue (still propagating path
   * containment errors).
   */
  readonly resolveMode?: 'emit' | 'diagnose';
}

/** Input to {@link emitDevtoolsRegistry}. */
export interface EmitDevToolsRegistryInput {
  /** Project root directory. */
  readonly projectRoot: string;
  /** Project-relative target directory; defaults to `'.netscript/generated/devtools'`. */
  readonly targetDir?: string;
  /** Project-relative staging parent directory; defaults to `'.netscript/generated/.staging'`. */
  readonly stagingParentDir?: string;
  /** Optional host descriptor and base configuration. */
  readonly host?: DevToolsEmitterHostConfig;
  /** Optional pre-loaded plugin envelopes (bypasses out-of-process discovery when supplied). */
  readonly plugins?: readonly LoadedPluginEnvelopes[];
  /** Optional pre-attributed diagnoses (such as lifecycle `load-failure` exclusions) merged into `devtools.diagnosis.json`. */
  readonly extraDiagnoses?: readonly AttributedDevToolsDiagnosis[];
  /** Optional extra non-fatal warnings merged into `devtools.diagnosis.json` and returned to callers. */
  readonly extraWarnings?: readonly string[];
  /** When `true`, stage and type-check without swapping into `targetDir`. */
  readonly dryRun?: boolean;
}

/** Dependencies for {@link emitDevtoolsRegistry}. */
export interface EmitDevToolsRegistryDependencies {
  /** Filesystem port supplying physical path containment. */
  readonly fs: FileSystemPort;
  /** Process runner used for out-of-process probing and staged `deno check`. */
  readonly process: ProcessPort;
  /** Optional custom manifest reader for tests. */
  readonly readInstalledManifests?: (
    projectRoot: string,
  ) => Promise<readonly InstalledInstallerManifest[]>;
  /** Optional custom staged `deno check` runner. */
  readonly checkRunner?: ReplaceSetCheckRunner;
  /** Optional filesystem op overrides for rollback fault-injection tests. */
  readonly fileOps?: Partial<ReplaceSetFileOps>;
  /** Optional Deno executable path override. */
  readonly denoCommand?: string;
  /** Optional lifecycle hooks for mid-generation crash and rollback tests. */
  readonly hooks?: TransactionalReplaceSetHooks;
}

/** One validated, resolved DevTools contribution ready for deterministic emission. */
export interface ResolvedDevToolsItem extends ResolvedContribution {
  readonly identity: ContributionIdentity;
  readonly kind: DevToolsKind;
  readonly zone: string;
  readonly title: string;
  readonly description?: string;
  readonly icon?: string;
  readonly routePath?: string;
  readonly moduleSpecifier?: string;
  readonly loaderSpecifier?: string;
  readonly islandSpecifiers: readonly string[];
  readonly cssSpecifiers: readonly string[];
  readonly link?: unknown;
}

/** One resolved DevTools read procedure reference. */
export interface ResolvedDevToolsProcedure {
  readonly identity: ContributionIdentity;
  readonly reference: DevToolsProcedureReference;
  readonly resolvedModuleSpecifier: string;
}

/** One DevTools diagnosis attributed to an installation and optional contribution. */
export interface AttributedDevToolsDiagnosis {
  readonly installationId: string;
  readonly mountId: string;
  readonly packageName: string;
  readonly fullyQualifiedId?: string;
  readonly diagnosis: ContributionDiagnosis;
}

/** Complete, deterministic plan for rendering the DevTools replace-set. */
export interface ResolvedDevToolsPlan {
  readonly devtoolsBase: string;
  readonly identities: readonly ContributionIdentity[];
  readonly contributions: readonly ResolvedDevToolsItem[];
  readonly procedures: readonly ResolvedDevToolsProcedure[];
  readonly islandSpecifiers: readonly string[];
  readonly cssSpecifiers: readonly string[];
  readonly checkedModuleSpecifiers: readonly string[];
  readonly diagnoses: readonly AttributedDevToolsDiagnosis[];
  readonly missingExports?: readonly AttributedMissingExport[];
  readonly warnings: readonly string[];
}

/** Result returned by {@link emitDevtoolsRegistry}. */
export interface EmitDevToolsRegistryResult {
  /** Underlying shared transactional replace-set outcome. */
  readonly transaction: TransactionalReplaceSetResult;
  /** Six-state diagnoses recorded in `devtools.diagnosis.json`. */
  readonly diagnoses: readonly AttributedDevToolsDiagnosis[];
  /** Non-fatal generate-time warnings (unmatched anchors, ignored envelope `base`). */
  readonly warnings: readonly string[];
  /** Count of active DevTools contributions emitted. */
  readonly contributionCount: number;
}

/** Attribution metadata linking a {@link DevToolsEmissionError} to the offending installation(s). */
export interface DevToolsErrorAttribution {
  /** Offending installation id(s), when attributable. */
  readonly installationIds?: readonly string[];
  /** Offending fully-qualified contribution id, when attributable. */
  readonly fullyQualifiedId?: string;
  /** Offending module export or specifier, when attributable. */
  readonly module?: string;
}

/** Generate-time error raised on invalid DevTools identity, order, procedure, or discovery state. */
export class DevToolsEmissionError extends Error {
  /** Machine-readable error code. */
  readonly code:
    | 'invalid-manifest'
    | 'invalid-envelope'
    | 'invalid-contribution'
    | 'identity-collision'
    | 'order-out-of-range'
    | 'invalid-procedure'
    | 'missing-export';
  /** Optional structured attribution for per-installation lifecycle exclusion. */
  readonly attribution?: DevToolsErrorAttribution;

  constructor(
    code: DevToolsEmissionError['code'],
    message: string,
    cause?: unknown,
    attribution?: DevToolsErrorAttribution,
  ) {
    super(message, { cause });
    this.name = 'DevToolsEmissionError';
    this.code = code;
    this.attribution = attribution;
  }
}

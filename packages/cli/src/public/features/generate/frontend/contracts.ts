/**
 * Contracts for the `app` frontend transactional registry emitter.
 *
 * @module
 */

import type {
  A2uiCatalogContribution,
  AppContributionBase,
  AppDescriptorContribution,
  AppHostDescriptor,
  ContributionDiagnosis,
  ContributionIdentity,
  FrontendBudgets,
  IslandContribution,
  McpAppResourceContribution,
  NavContribution,
  ProcedureContribution,
  RouteContribution,
  ZoneContribution,
} from '@netscript/plugin-frontend-core';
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

/** Default project-relative output directory for the `app` frontend replace-set (RFC 0010 §1). */
export const DEFAULT_APP_FRONTEND_TARGET_DIR = '.netscript/generated/app' as const;

/** Fixed filenames emitted by every `app` frontend replace-set transaction. */
export const APP_FRONTEND_FILENAMES = [
  'frontend.check.ts',
  'frontend.css',
  'frontend.diagnosis.json',
  'frontend.gateway.ts',
  'frontend.islands.ts',
  'frontend.registry.ts',
  'frontend.routes.ts',
] as const;

/** Canonical gateway mount prefix shared by generated gateway routes and host runtimes. */
export const FRONTEND_GATEWAY_PREFIX = '/api/plugins' as const;

/** Default reserved host paths no plugin mount base or route may occupy or shadow. */
export const DEFAULT_APP_RESERVED_PATHS: readonly string[] = Object.freeze([
  '/_fresh',
  '/api',
  FRONTEND_GATEWAY_PREFIX,
  '/_ns',
]);

/** Host configuration for generating or diagnosing the `app` frontend replace-set. */
export interface AppFrontendHostConfig {
  /** Optional host surface descriptor override; defaults to standard `app` v1 zones and families. */
  readonly descriptor?: Partial<AppHostDescriptor>;
  /** Host application `basePath` prefix (for example `'/console'`); defaults to `''`. */
  readonly basePath?: string;
  /** Host-owned mount base overrides keyed by `mountId`. */
  readonly basePathOverrides?: Readonly<Record<string, string>>;
  /** Optional host-approved gateway procedure grants keyed by `<mountId>/<procedureId>`. */
  readonly approvedProcedures?: ReadonlySet<string>;
  /**
   * Resolution posture: `'emit'` (default) enforces fail-install errors; `'diagnose'` collects
   * every diagnosis and missing export across all installations without aborting on the first
   * blocking issue (still propagating path containment errors).
   */
  readonly resolveMode?: 'emit' | 'diagnose';
}

/** Input to {@link emitAppFrontendRegistry}. */
export interface EmitAppFrontendInput {
  /** Project root directory. */
  readonly projectRoot: string;
  /** Project-relative target directory; defaults to `'.netscript/generated/app'`. */
  readonly targetDir?: string;
  /** Project-relative staging parent directory; defaults to `'.netscript/generated/.staging'`. */
  readonly stagingParentDir?: string;
  /** Optional host descriptor and basePath configuration. */
  readonly host?: AppFrontendHostConfig;
  /** Optional pre-loaded plugin envelopes (bypasses out-of-process discovery when supplied). */
  readonly plugins?: readonly LoadedPluginEnvelopes[];
  /** When `true`, stage and type-check without modifying live files. */
  readonly dryRun?: boolean;
}

/** Dependencies for {@link emitAppFrontendRegistry}. */
export interface EmitAppFrontendDependencies {
  /** Filesystem port supplying physical containment resolution. */
  readonly fs: FileSystemPort;
  /** Process runner used for out-of-process envelope probing and staged `deno check`. */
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
  /** Optional lifecycle hooks for crash/rollback tests. */
  readonly hooks?: TransactionalReplaceSetHooks;
}

/** One resolved route contribution ready for emission. */
export interface ResolvedAppRoute {
  readonly identity: ContributionIdentity;
  readonly fullyQualifiedId: string;
  readonly contribution: RouteContribution;
  readonly resolvedBase: string;
  readonly composedBase: string;
  readonly relativePattern: string;
  readonly fullPath: string;
  readonly params: readonly string[];
  readonly loaderSpecifier: string;
  readonly viewSpecifier?: string;
  readonly cssSpecifiers: readonly string[];
}

/** One resolved zone contribution ready for emission. */
export interface ResolvedAppZoneContribution {
  readonly identity: ContributionIdentity;
  readonly id: string;
  readonly apiMajor: number;
  readonly fullyQualifiedId: string;
  readonly order?: number;
  readonly contribution: ZoneContribution;
  readonly loaderSpecifier?: string;
  readonly viewSpecifier: string;
  readonly cssSpecifiers: readonly string[];
}

/** One resolved descriptor contribution ready for emission. */
export interface ResolvedAppDescriptor {
  readonly identity: ContributionIdentity;
  readonly id: string;
  readonly apiMajor: number;
  readonly fullyQualifiedId: string;
  readonly order?: number;
  readonly contribution: AppDescriptorContribution;
}

/** One resolved island contribution ready for emission. */
export interface ResolvedAppIsland {
  readonly identity: ContributionIdentity;
  readonly fullyQualifiedId: string;
  readonly contribution: IslandContribution;
  readonly moduleSpecifier: string;
  readonly cssSpecifiers: readonly string[];
}

/** One resolved navigation contribution ready for emission. */
export interface ResolvedAppNav {
  readonly identity: ContributionIdentity;
  readonly id: string;
  readonly apiMajor: number;
  readonly fullyQualifiedId: string;
  readonly order?: number;
  readonly contribution: NavContribution;
  readonly resolvedHref?: string;
}

/** One resolved gateway procedure request ready for emission. */
export interface ResolvedAppProcedure {
  readonly identity: ContributionIdentity;
  readonly fullyQualifiedId: string;
  readonly contribution: ProcedureContribution;
  readonly gatewayPath: string;
  readonly granted: boolean;
}

/** One resolved `a2ui-catalog` contribution ready for emission. */
export interface ResolvedAppA2uiCatalog {
  readonly identity: ContributionIdentity;
  readonly fullyQualifiedId: string;
  readonly contribution: A2uiCatalogContribution;
  readonly catalogSchemaSpecifier: string;
  readonly macroSpecifier?: string;
  readonly rendererSpecifier?: string;
}

/** One resolved `mcp-app-resource` contribution ready for emission. */
export interface ResolvedAppMcpAppResource {
  readonly identity: ContributionIdentity;
  readonly fullyQualifiedId: string;
  readonly contribution: McpAppResourceContribution;
  readonly htmlAssetSpecifier: string;
}

/** One recorded diagnosis attributed to an installation and optional contribution. */
export interface AttributedContributionDiagnosis {
  readonly installationId: string;
  readonly mountId: string;
  readonly packageName: string;
  readonly fullyQualifiedId?: string;
  readonly diagnosis: ContributionDiagnosis;
}

/** Deterministic, validated plan for rendering the `app` frontend replace-set. */
export interface ResolvedAppFrontendPlan {
  readonly basePath: string;
  readonly identities: readonly ContributionIdentity[];
  readonly resolvedBases: Readonly<Record<string, string>>;
  readonly routes: readonly ResolvedAppRoute[];
  readonly zones: readonly ResolvedAppZoneContribution[];
  readonly descriptors: readonly ResolvedAppDescriptor[];
  readonly islands: readonly ResolvedAppIsland[];
  readonly nav: readonly ResolvedAppNav[];
  readonly procedures: readonly ResolvedAppProcedure[];
  readonly a2uiCatalogs: readonly ResolvedAppA2uiCatalog[];
  readonly mcpAppResources: readonly ResolvedAppMcpAppResource[];
  readonly cssSpecifiers: readonly string[];
  readonly checkedModuleSpecifiers: readonly string[];
  readonly diagnoses: readonly AttributedContributionDiagnosis[];
  readonly missingExports?: readonly AttributedMissingExport[];
  readonly warnings: readonly string[];
  readonly budgetsByMount: Readonly<Record<string, FrontendBudgets>>;
}

/** Result returned by {@link emitAppFrontendRegistry}. */
export interface EmitAppFrontendResult {
  /** Underlying transactional replace-set outcome. */
  readonly transaction: TransactionalReplaceSetResult;
  /** Generate-time diagnoses recorded in `frontend.diagnosis.json`. */
  readonly diagnoses: readonly AttributedContributionDiagnosis[];
  /** Non-fatal generate-time warnings (for example unmatched anchors). */
  readonly warnings: readonly string[];
  /** Total active contributions emitted. */
  readonly contributionCount: number;
}

/** Generate-time error raised when an `app` frontend contribution fails validation or collision rules. */
export class FrontendEmissionError extends Error {
  /** Machine-readable failure code. */
  readonly code:
    | 'invalid-manifest'
    | 'invalid-envelope'
    | 'invalid-contribution'
    | 'identity-collision'
    | 'uri-collision'
    | 'route-collision'
    | 'base-path-collision'
    | 'reserved-path'
    | 'missing-export'
    | 'unsupported-layout'
    | 'param-mismatch'
    | 'unknown-nav-route'
    | 'diagnosis-blocked';

  constructor(code: FrontendEmissionError['code'], message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'FrontendEmissionError';
    this.code = code;
  }
}

/** Convenience alias for any validated contribution base entry. */
export type AppContributionRecord = AppContributionBase & { readonly kind: string };

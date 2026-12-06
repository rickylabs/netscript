import { z } from 'zod';
import { isSafeExportPath } from './export-path.ts';

/**
 * Current published schema version for `scaffold.plugin.json`.
 *
 * The version stays `1` when a manifest gains an optional top-level block: the installer schema
 * keeps unknown top-level keys, so an older host parses a newer manifest and ignores the block.
 * The version changes only for a change an older host cannot safely ignore.
 */
export const PLUGIN_MANIFEST_SCHEMA_VERSION = 1;

/** Declared Deno permissions required by a plugin-owned scaffolder. */
export interface PluginScaffolderRequiredPermissions {
  /** Network hosts or permission scopes required by the scaffolder. */
  readonly net: readonly string[];
  /** Read paths or permission scopes required by the scaffolder. */
  readonly read: readonly string[];
  /** Write paths or permission scopes required by the scaffolder. */
  readonly write: readonly string[];
}

/** Capability summary statically declared by a plugin manifest. */
export interface PluginManifestCapabilities {
  /** Whether the plugin scaffolder adds database migration or schema files. */
  readonly hasDatabaseMigrations: boolean;
  /** Whether the plugin scaffolder adds service routes or HTTP endpoints. */
  readonly hasRoutes: boolean;
  /** Whether the plugin scaffolder adds background workers or processors. */
  readonly hasBackgroundWorkers: boolean;
  /** Whether the plugin-owned scaffolder accepts the optional MCP scaffold request. */
  readonly supportsMcpScaffold?: boolean;
}

/** Plugin-owned scaffold entrypoint declared by the manifest. */
export interface PluginManifestScaffolder {
  /** Published export path that implements the scaffold entrypoint. */
  readonly export: string;
  /** Static permission declaration for the scaffold entrypoint. */
  readonly requiredPermissions: PluginScaffolderRequiredPermissions;
}

/** Script export executed after a plugin-owned scaffold succeeds. */
export interface PluginManifestPostScript {
  /** Published export path or local script path to execute. */
  readonly export: string;
  /** Static arguments passed to the post-script. */
  readonly args?: readonly string[];
}

/** Compatibility metadata for existing plugin-kind provider registration. */
export interface PluginManifestProvider {
  /** Plugin kind registered by the provider. */
  readonly kind: string;
  /** Human-readable provider name. */
  readonly displayName: string;
  /** Provider category used by the host plugin registry. */
  readonly category: 'plugin' | 'background-processor';
  /** Port range bucket used by generated services. */
  readonly portRangeKey: string;
  /** Default runtime permissions for generated services. */
  readonly defaultPermissions: readonly string[];
  /** Optional watch flag used by generated dev commands. */
  readonly watchFlag?: string;
  /** Default background or service entrypoint. */
  readonly defaultEntrypoint: string;
  /** Default service entrypoint, omitted when the plugin has no service. */
  readonly defaultServiceEntrypoint?: string;
  /** Whether the provider requires database wiring by default. */
  readonly defaultRequiresDb: boolean;
  /** Whether the provider requires Deno KV wiring by default. */
  readonly defaultRequiresKv: boolean;
  /** Plugin category used by runtime tooling. */
  readonly pluginType: 'background-processor' | 'api' | 'frontend' | 'utility';
  /** Whether generated services support configurable concurrency. */
  readonly supportsConcurrency: boolean;
  /** Environment variable used to configure concurrency. */
  readonly concurrencyEnvVar: string | null;
  /** Default concurrency when supported. */
  readonly defaultConcurrency: number | null;
  /** Whether telemetry is enabled by default. */
  readonly defaultTelemetry: boolean;
  /** Required infrastructure capabilities. */
  readonly infrastructureRequires: readonly string[];
  /** Optional infrastructure dependency capabilities. */
  readonly infrastructureOptionalDeps: readonly string[];
}

/** Compatibility metadata for existing first-party source-copy discovery. */
export interface PluginManifestOfficialSource {
  /** Canonical first-party plugin source name. */
  readonly canonicalName: string;
  /** Source plugin directory name. */
  readonly pluginDir?: string;
  /** Optional background source directory name. */
  readonly backgroundDir?: string;
  /** Service entrypoint copied or generated for the plugin. */
  readonly serviceEntrypoint?: string;
  /** Optional background entrypoint copied or generated for the plugin. */
  readonly backgroundEntrypoint?: string;
  /** Plugin adapter module that owns static doctor checks. */
  readonly doctorEntrypoint?: string;
  /** Generated service configuration key. */
  readonly serviceConfigKey?: string;
  /** Generated service port. */
  readonly servicePort?: number;
  /** Generated background worker port. Zero requests host allocation. */
  readonly backgroundPort: number;
  /** Whether the plugin source requires database wiring. */
  readonly requiresDb?: boolean;
  /** Whether the plugin source requires Deno KV wiring. */
  readonly requiresKv?: boolean;
  /** Runtime permissions used by generated plugin services. */
  readonly permissions?: readonly string[];
  /** First-party plugin source dependencies by directory name. */
  readonly dependencies?: readonly string[];
  /** Generated plugin service references. */
  readonly pluginReferences?: readonly string[];
}

/** Named host resources that consume a plugin producer. */
export interface PluginManifestLinkingConsumers {
  /** Service configuration keys that receive the plugin reference. */
  readonly services?: readonly string[];
  /** App configuration keys that receive the plugin reference. */
  readonly apps?: readonly string[];
}

/** Declarative resource-linking contract shared by first- and third-party plugins. */
export interface PluginManifestLinking {
  /** Stable plugin identity used to resolve declared plugin dependencies. */
  readonly canonicalName: string;
  /** Plugin resource configuration key exposed to consumers. */
  readonly resourceConfigKey: string;
  /** Optional background-processor configuration key owned by the plugin. */
  readonly backgroundConfigKey?: string;
  /** Canonical plugin dependencies resolved to their installed resource keys. */
  readonly dependencies?: readonly string[];
  /** Explicit plugin resource keys referenced by this producer. */
  readonly pluginReferences?: readonly string[];
  /** Named service and app resources that consume this producer. */
  readonly consumers: PluginManifestLinkingConsumers;
}

/** Database requirement selected from a plugin's finite configuration values. */
export interface PluginDatabaseRequirement {
  /** Environment variable selecting the backend or storage mode. */
  readonly environmentVariable: string;
  /** Value used when neither the environment nor project configuration selects one. */
  readonly defaultValue: string;
  /** Ordered property paths into appsettings.json, after the project .env. */
  readonly appsettingsPaths: readonly (readonly string[])[];
  /** Supported selector values and whether each requires SQL/schema contributions. */
  readonly values: Readonly<Record<string, boolean>>;
}

/**
 * Published `scaffold.plugin.json` contract consumed by NetScript installers.
 *
 * Parsing keeps top-level keys this version does not know, so a manifest written for a newer host
 * still parses here. Every field listed below is validated strictly.
 */
export interface PluginInstallerManifest {
  /** Published protocol schema version. */
  readonly schemaVersion: typeof PLUGIN_MANIFEST_SCHEMA_VERSION;
  /** Published plugin package name. */
  readonly name: string;
  /** Published plugin package version. */
  readonly version: string;
  /** Human-readable plugin name. */
  readonly displayName: string;
  /** Human-readable plugin description. */
  readonly description: string;
  /** Peer package requirements expected by the plugin scaffolder. */
  readonly peerDependencies: Readonly<Record<string, string>>;
  /** Static capability summary used before plugin code executes. */
  readonly capabilities: PluginManifestCapabilities;
  /** Plugin-owned scaffold entrypoint metadata. */
  readonly scaffolder: PluginManifestScaffolder;
  /** Optional plugin-owned scripts executed after a successful scaffold. */
  readonly postScripts?: readonly PluginManifestPostScript[];
  /** Existing provider metadata retained for first-party compatibility. */
  readonly provider?: PluginManifestProvider;
  /** Existing source metadata retained for first-party compatibility. */
  readonly officialSource?: PluginManifestOfficialSource;
  /** Resource links reconciled generically for first- and third-party plugins. */
  readonly linking?: PluginManifestLinking;
  /** Optional configuration-dependent SQL requirement, resolved before installation. */
  readonly databaseRequirement?: PluginDatabaseRequirement;
  /**
   * Optional pointer to the plugin's frontend contribution module.
   *
   * Parsing keeps this block without validating it. Hosts validate it at generate time with
   * `validateFrontendPointerAtGenerateTime`, so a malformed block fails generation for this
   * plugin and never fails the manifest parse.
   */
  readonly frontend?: unknown;
}

const databaseRequirementSchema: z.ZodType<PluginDatabaseRequirement> = z.object({
  environmentVariable: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
  defaultValue: z.string().min(1),
  appsettingsPaths: z.array(z.array(z.string().min(1)).min(1).readonly()).readonly(),
  values: z.record(z.string().min(1), z.boolean()),
}).strict().refine((value) => Object.hasOwn(value.values, value.defaultValue), {
  message: 'The default database selector must be declared in values.',
});

const permissionValuesSchema: z.ZodType<readonly string[]> = z.array(z.string().min(1)).readonly();

const requiredPermissionsSchema: z.ZodType<PluginScaffolderRequiredPermissions> = z.object({
  net: permissionValuesSchema,
  read: permissionValuesSchema,
  write: permissionValuesSchema,
}).strict();

const capabilitiesSchema: z.ZodType<PluginManifestCapabilities> = z.object({
  hasDatabaseMigrations: z.boolean(),
  hasRoutes: z.boolean(),
  hasBackgroundWorkers: z.boolean(),
  supportsMcpScaffold: z.boolean().optional(),
}).strict();

const exportPathSchema = z.string().min(1).refine(isSafeExportPath, {
  message: 'Expected a relative package export path such as "./scaffold" without traversal.',
});

const scaffolderSchema: z.ZodType<PluginManifestScaffolder> = z.object({
  export: exportPathSchema,
  requiredPermissions: requiredPermissionsSchema,
}).strict();

const postScriptSchema: z.ZodType<PluginManifestPostScript> = z.object({
  export: exportPathSchema,
  args: z.array(z.string()).readonly().optional(),
}).strict();

const providerSchema: z.ZodType<PluginManifestProvider> = z.object({
  kind: z.string().min(1),
  displayName: z.string().min(1),
  category: z.enum(['plugin', 'background-processor']),
  portRangeKey: z.string().min(1),
  defaultPermissions: z.array(z.string().min(1)).readonly(),
  watchFlag: z.string().min(1).optional(),
  defaultEntrypoint: z.string().min(1),
  defaultServiceEntrypoint: z.string().min(1).optional(),
  defaultRequiresDb: z.boolean(),
  defaultRequiresKv: z.boolean(),
  pluginType: z.enum(['background-processor', 'api', 'frontend', 'utility']),
  supportsConcurrency: z.boolean(),
  concurrencyEnvVar: z.string().min(1).nullable(),
  defaultConcurrency: z.number().int().positive().nullable(),
  defaultTelemetry: z.boolean(),
  infrastructureRequires: z.array(z.string().min(1)).readonly(),
  infrastructureOptionalDeps: z.array(z.string().min(1)).readonly(),
}).strict();

const officialSourceSchema: z.ZodType<PluginManifestOfficialSource> = z.object({
  canonicalName: z.string().min(1),
  pluginDir: z.string().min(1).optional(),
  backgroundDir: z.string().min(1).optional(),
  serviceEntrypoint: z.string().min(1).optional(),
  backgroundEntrypoint: z.string().min(1).optional(),
  doctorEntrypoint: z.string().min(1).optional(),
  serviceConfigKey: z.string().min(1).optional(),
  servicePort: z.number().int().nonnegative().optional(),
  backgroundPort: z.number().int().nonnegative().default(0),
  requiresDb: z.boolean().optional(),
  requiresKv: z.boolean().optional(),
  permissions: z.array(z.string().min(1)).readonly().optional(),
  dependencies: z.array(z.string().min(1)).readonly().optional(),
  pluginReferences: z.array(z.string().min(1)).readonly().optional(),
}).strict();

const linkingIdentifierSchema = z.string().min(1);

const linkingConsumersSchema: z.ZodType<PluginManifestLinkingConsumers> = z.object({
  services: z.array(linkingIdentifierSchema).readonly().optional(),
  apps: z.array(linkingIdentifierSchema).readonly().optional(),
}).strict();

const linkingSchema: z.ZodType<PluginManifestLinking> = z.object({
  canonicalName: linkingIdentifierSchema,
  resourceConfigKey: linkingIdentifierSchema,
  backgroundConfigKey: linkingIdentifierSchema.optional(),
  dependencies: z.array(linkingIdentifierSchema).readonly().optional(),
  pluginReferences: z.array(linkingIdentifierSchema).readonly().optional(),
  consumers: linkingConsumersSchema,
}).strict();

const ATOMIC_SERVICE_SHAPE_ERROR =
  'PLUGIN_OFFICIAL_SOURCE_SERVICE_SHAPE_INCOMPLETE: officialSource.serviceEntrypoint, ' +
  'and officialSource.serviceConfigKey must be provided together or both omitted.';

/** Validation issue exposed by the plugin installer manifest schema. */
export interface PluginInstallerManifestSchemaIssue {
  /** Path segments locating the invalid value. */
  readonly path: readonly PropertyKey[];
  /** Human-readable validation message. */
  readonly message: string;
}

/** Stable public validation surface for the plugin installer manifest schema. */
export interface PluginInstallerManifestValidator {
  /** Parse a value or throw when it is not a valid installer manifest. */
  parse(value: unknown): PluginInstallerManifest;
  /** Parse a value without throwing. */
  safeParse(value: unknown):
    | { readonly success: true; readonly data: PluginInstallerManifest }
    | {
      readonly success: false;
      readonly error: { readonly issues: readonly PluginInstallerManifestSchemaIssue[] };
    };
}

/**
 * Zod validator for the published NetScript plugin installer manifest.
 *
 * Unknown top-level keys are kept in the parsed value. Nested objects stay strict, so an unknown
 * key inside `capabilities`, `scaffolder`, `provider`, or another known block is still rejected.
 */
export const PluginInstallerManifestSchema: PluginInstallerManifestValidator = z.object({
  schemaVersion: z.literal(PLUGIN_MANIFEST_SCHEMA_VERSION),
  name: z.string().min(1),
  version: z.string().min(1),
  displayName: z.string().min(1),
  description: z.string().min(1),
  peerDependencies: z.record(z.string().min(1), z.string().min(1)),
  capabilities: capabilitiesSchema,
  scaffolder: scaffolderSchema,
  postScripts: z.array(postScriptSchema).readonly().optional(),
  provider: providerSchema.optional(),
  officialSource: officialSourceSchema.optional(),
  linking: linkingSchema.optional(),
  databaseRequirement: databaseRequirementSchema.optional(),
  frontend: z.unknown().optional(),
}).passthrough().superRefine((manifest, context) => {
  const serviceIdentityFields = [
    manifest.officialSource?.serviceEntrypoint,
    manifest.officialSource?.serviceConfigKey,
  ];
  const presentFields = serviceIdentityFields.filter((value) => value !== undefined).length;
  const portWithoutService = manifest.officialSource?.servicePort !== undefined &&
    presentFields === 0;
  if (
    (presentFields !== 0 && presentFields !== serviceIdentityFields.length) ||
    portWithoutService
  ) {
    context.addIssue({
      code: 'custom',
      path: ['officialSource'],
      message: ATOMIC_SERVICE_SHAPE_ERROR,
    });
  }
});

/** Single validation issue returned by plugin manifest parsing. */
export interface PluginManifestParseIssue {
  /** Dot-separated path to the invalid manifest field. */
  readonly path: string;
  /** Human-readable validation failure. */
  readonly message: string;
}

/** Validation failure returned when a plugin manifest cannot be parsed. */
export interface PluginManifestParseError {
  /** Human-readable failure summary. */
  readonly message: string;
  /** Structured validation issues suitable for CLI rendering. */
  readonly issues: readonly PluginManifestParseIssue[];
}

/** Result returned by static plugin manifest parsing. */
export type PluginManifestParseResult =
  | { readonly ok: true; readonly manifest: PluginInstallerManifest }
  | { readonly ok: false; readonly error: PluginManifestParseError };

/** Parse and validate a plugin manifest without executing plugin code. */
export function parsePluginManifest(json: unknown): PluginManifestParseResult {
  const schemaVersion = readSchemaVersion(json);
  if (schemaVersion !== undefined && schemaVersion !== PLUGIN_MANIFEST_SCHEMA_VERSION) {
    return invalidManifest(
      `Unsupported plugin manifest schemaVersion ${
        String(schemaVersion)
      }; expected ${PLUGIN_MANIFEST_SCHEMA_VERSION}.`,
      [{ path: 'schemaVersion', message: 'Unsupported schema version.' }],
    );
  }

  const result = PluginInstallerManifestSchema.safeParse(json);
  if (result.success) {
    return { ok: true, manifest: result.data };
  }

  return invalidManifest(
    'Plugin manifest validation failed.',
    result.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.') || '<root>',
      message: issue.message,
    })),
  );
}

function readSchemaVersion(json: unknown): unknown {
  if (typeof json !== 'object' || json === null || !('schemaVersion' in json)) {
    return undefined;
  }

  return json.schemaVersion;
}

function invalidManifest(
  message: string,
  issues: readonly PluginManifestParseIssue[],
): PluginManifestParseResult {
  return { ok: false, error: { message, issues } };
}

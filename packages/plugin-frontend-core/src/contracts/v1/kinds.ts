/**
 * The `route`, `island`, `nav`, `procedure`, `a2ui-catalog`, and `mcp-app-resource` contribution
 * kinds, the closed kind list, and the typed renderer registry. Each kind is its own interface;
 * there is no catch-all contribution type.
 *
 * @module
 */

import type { AppContributionBase, FrontendBudgets, ModuleRef } from './app-family.ts';
import type { AppDescriptorContribution } from './descriptor.ts';
import type { AppNavZoneId, ZoneContribution } from './zones.ts';

/**
 * A `route` contribution: a page under the plugin's host-assigned mount.
 *
 * @example A route with its own budget
 * ```ts
 * import type { RouteContribution } from '@netscript/plugin-frontend-core';
 *
 * const route: RouteContribution = {
 *   kind: 'route',
 *   id: 'jobs',
 *   apiMajor: 1,
 *   title: 'Background Jobs',
 *   routePattern: '/jobs',
 *   loaderExport: './frontend/loaders/jobs',
 *   viewExport: './frontend/routes/jobs',
 *   budgets: { initialJsKb: 12 },
 * };
 * console.log(route.routePattern); // /jobs
 * ```
 */
export interface RouteContribution extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'route';
  /** Route pattern relative to the plugin mount: `'/jobs'`, `'/jobs/:id'`. */
  readonly routePattern: string;
  /** Framework-free data loader module exporting a `PortableRouteLoader`. */
  readonly loaderExport: ModuleRef;
  /** View module the host's renderer adapter loads. */
  readonly viewExport?: ModuleRef;
  /** Package-owned stylesheets for the route. */
  readonly cssExports?: readonly ModuleRef[];
  /** Budgets for this route alone; the family test kit asserts them. */
  readonly budgets?: FrontendBudgets;
}

/**
 * An `island` contribution: a client component the host's build includes.
 *
 * @example An island named by its package subpath
 * ```ts
 * import type { IslandContribution } from '@netscript/plugin-frontend-core';
 *
 * const island: IslandContribution = {
 *   kind: 'island',
 *   id: 'job-table',
 *   apiMajor: 1,
 *   title: 'Job table',
 *   moduleSpec: './frontend/islands/job-table',
 *   maxJsKb: 8,
 * };
 * console.log(island.moduleSpec); // ./frontend/islands/job-table
 * ```
 */
export interface IslandContribution extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'island';
  /** Package subpath of the island module: `'./frontend/islands/job-table'`. */
  readonly moduleSpec: ModuleRef;
  /** Package-owned stylesheets for the island. */
  readonly cssExports?: readonly ModuleRef[];
  /** JavaScript ceiling for the island, in KiB. */
  readonly maxJsKb?: number;
}

/**
 * Where a `nav` entry points. Each target kind is explicit; there are no ambiguous strings.
 *
 * @example Each target kind
 * ```ts
 * import type { NavTarget } from '@netscript/plugin-frontend-core';
 *
 * const targets: readonly NavTarget[] = [
 *   { kind: 'route', routeId: 'jobs' },
 *   { kind: 'href', href: '/settings' },
 *   { kind: 'external', href: 'https://example.com/docs' },
 * ];
 * console.log(targets.map((target) => target.kind)); // ['route', 'href', 'external']
 * ```
 */
export type NavTarget =
  | {
    /** A route of the same plugin; the host composes the mount base. */
    readonly kind: 'route';
    /** The `id` of the plugin's route contribution. */
    readonly routeId: string;
  }
  | {
    /** A host-internal absolute path. */
    readonly kind: 'href';
    /** Absolute path starting with `/`. */
    readonly href: string;
  }
  | {
    /** An external URL; the host enforces `rel="noopener"`. */
    readonly kind: 'external';
    /** Absolute URL. */
    readonly href: string;
  };

/**
 * A `nav` contribution: one navigation entry.
 *
 * @example A sidebar entry with a count badge
 * ```ts
 * import type { NavContribution } from '@netscript/plugin-frontend-core';
 *
 * const nav: NavContribution = {
 *   kind: 'nav',
 *   id: 'jobs-link',
 *   apiMajor: 1,
 *   title: 'Jobs',
 *   zone: 'app.nav.sidebar/v1',
 *   label: 'Jobs',
 *   target: { kind: 'route', routeId: 'jobs' },
 *   countQuery: 'countFailedJobs',
 * };
 * console.log(nav.label); // Jobs
 * ```
 */
export interface NavContribution extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'nav';
  /** The navigation zone. */
  readonly zone: AppNavZoneId;
  /** Entry label. */
  readonly label: string;
  /** Where the entry points. */
  readonly target: NavTarget;
  /** Active-state matching; defaults to `'prefix'`. */
  readonly match?: 'exact' | 'prefix';
  /** Procedure id of a non-blocking count badge query. */
  readonly countQuery?: string;
}

/**
 * A `procedure` contribution: a request that the host gateway expose one procedure of the plugin's
 * own contract to the browser. It is not a grant. The host decides whether to approve it, and the
 * approved grant (its authorization policy and parameter binding) is host data, not part of this
 * contribution.
 *
 * @example Request one procedure
 * ```ts
 * import type { ProcedureContribution } from '@netscript/plugin-frontend-core';
 *
 * const procedure: ProcedureContribution = {
 *   kind: 'procedure',
 *   id: 'get-job',
 *   apiMajor: 1,
 *   title: 'Get job',
 *   procedureId: 'getJob',
 *   owningService: 'workers',
 * };
 * console.log(procedure.procedureId); // getJob
 * ```
 */
export interface ProcedureContribution extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'procedure';
  /** Procedure name in the plugin's contract: `'getJob'`. */
  readonly procedureId: string;
  /** Service that owns the procedure: `'workers'`. */
  readonly owningService: string;
}

/**
 * Canonical URI identifying an A2UI v1.0 catalog. Supports both standard A2UI 1.0 `https://`
 * catalog URLs and custom NetScript plugin `a2ui://` catalog URIs.
 *
 * Catalog URIs must be globally unique across all installed frontend mounts; duplicate claims
 * fail closed in {@linkcode defineFrontend} and the CLI emitter, and quarantine in `plugin doctor`.
 *
 * @example Valid catalog URI
 * ```ts
 * import type { A2uiCatalogUri } from '@netscript/plugin-frontend-core';
 *
 * const customUri: A2uiCatalogUri = 'a2ui://acme-workflows/cards/v1';
 * const standardUri: A2uiCatalogUri = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
 * console.log(customUri, standardUri);
 * ```
 */
export type A2uiCatalogUri = `a2ui://${string}` | `https://${string}`;

/**
 * An `a2ui-catalog` contribution: declares a plugin's A2UI v1.0 catalog URI (standard `https://`
 * catalog URL or custom plugin `a2ui://` URI), framework-free catalog schema export, optional
 * server-side macro export, optional Fresh/Preact renderer export, and optional secret-checked
 * metadata.
 *
 * Each `catalogUri` must be globally unique across installed frontend mounts; multi-installable
 * plugins must parameterize or assign distinct URIs per mount rather than re-claiming a static URI.
 *
 * @example Declare an A2UI v1.0 catalog contribution
 * ```ts
 * import type { A2uiCatalogContribution } from '@netscript/plugin-frontend-core';
 *
 * const catalog: A2uiCatalogContribution = {
 *   kind: 'a2ui-catalog',
 *   id: 'workflow-cards',
 *   apiMajor: 1,
 *   title: 'Workflow Cards Catalog',
 *   catalogUri: 'a2ui://acme-workflows/cards/v1',
 *   catalogSchemaExport: './a2ui/catalog',
 *   macroExport: './a2ui/macros',
 *   rendererExport: './a2ui/renderer',
 * };
 * console.log(catalog.catalogUri);
 * ```
 */
export interface A2uiCatalogContribution extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'a2ui-catalog';
  /** Globally unique A2UI v1.0 catalog URI (`https://...` standard catalog URL or `a2ui://...` custom plugin URI). */
  readonly catalogUri: A2uiCatalogUri;
  /** Framework-free catalog schema export module. */
  readonly catalogSchemaExport: ModuleRef;
  /** Optional server-side macro export module. */
  readonly macroExport?: ModuleRef;
  /** Optional Fresh/Preact renderer export module. */
  readonly rendererExport?: ModuleRef;
  /** Optional portable metadata; verified fail-closed against unredacted secrets. */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/**
 * Canonical `ui://` URI identifying an MCP App HTML resource.
 *
 * @example Valid MCP App resource URI
 * ```ts
 * import type { McpAppResourceUri } from '@netscript/plugin-frontend-core';
 *
 * const uri: McpAppResourceUri = 'ui://acme-whiteboard/editor';
 * console.log(uri);
 * ```
 */
export type McpAppResourceUri = `ui://${string}`;

/** Closed list of CSP directive keys accepted on an MCP App resource's `_meta.ui.csp`. */
export const MCP_APP_CSP_KEYS = [
  'connectDomains',
  'resourceDomains',
  'frameDomains',
  'baseUriDomains',
] as const;

/** Closed list of browser permission keys accepted on an MCP App resource's `_meta.ui.permissions`. */
export const MCP_APP_PERMISSION_KEYS = [
  'camera',
  'microphone',
  'geolocation',
  'clipboardWrite',
] as const;

/** Content Security Policy origin allowlists declared on an MCP App resource's `_meta.ui.csp`. */
export interface McpAppResourceCsp {
  /** Origins allowed for `connect-src` (`fetch`, XHR, WebSocket). */
  readonly connectDomains?: readonly string[];
  /** Origins allowed for static resources (`script-src`, `style-src`, `img-src`, `font-src`, `media-src`). */
  readonly resourceDomains?: readonly string[];
  /** Origins allowed for nested iframes (`frame-src`). */
  readonly frameDomains?: readonly string[];
  /** Origins allowed for document `base-uri`. */
  readonly baseUriDomains?: readonly string[];
}

/**
 * Sandbox browser permissions declared on an MCP App resource's `_meta.ui.permissions`.
 * Each entry accepts either canonical ext-apps wire `{}` or an author-facing boolean flag.
 * Boolean flags are preserved as authored in the generated frontend registry and normalized
 * to wire `{}` objects (omitting `false`) by the MCP Apps runtime sanitizer.
 */
export interface McpAppResourcePermissions {
  /** Request `camera` Permission Policy delegation. */
  readonly camera?: boolean | Readonly<Record<string, never>>;
  /** Request `microphone` Permission Policy delegation. */
  readonly microphone?: boolean | Readonly<Record<string, never>>;
  /** Request `geolocation` Permission Policy delegation. */
  readonly geolocation?: boolean | Readonly<Record<string, never>>;
  /** Request `clipboard-write` Permission Policy delegation. */
  readonly clipboardWrite?: boolean | Readonly<Record<string, never>>;
}

/** Resource-level `_meta.ui` security and rendering metadata on an {@linkcode McpAppResourceContribution}. */
export interface McpAppResourceUiMeta {
  /** Per-resource CSP origin allowlists. */
  readonly csp?: McpAppResourceCsp;
  /** Per-resource browser capability permissions (booleans are preserved in the registry and normalized at runtime). */
  readonly permissions?: McpAppResourcePermissions;
  /** Visual preference requesting a host-drawn container border. */
  readonly prefersBorder?: boolean;
  /** Optional dedicated sandbox origin domain hint. */
  readonly domain?: string;
}

/**
 * Author-facing `_meta` envelope carried by an {@linkcode McpAppResourceContribution}.
 * Author-facing permission booleans are preserved verbatim in the generated frontend registry
 * and normalized to ext-apps wire `{}` objects by the MCP Apps runtime sanitizer.
 */
export interface McpAppResourceMeta {
  /** Resource-level MCP Apps UI security and rendering metadata. */
  readonly ui?: McpAppResourceUiMeta;
}

/**
 * An `mcp-app-resource` contribution: declares a plugin's globally unique `ui://` MCP App HTML
 * resource, package-relative JS/TS HTML asset module export (`export default "<!doctype html>..."`),
 * resource-level `_meta.ui` CSP and permission declarations, optional contract procedure binding,
 * and optional secret-checked metadata.
 *
 * Each `resourceUri` must be globally unique across installed frontend mounts; duplicate claims
 * fail closed in {@linkcode defineFrontend} and the CLI emitter, and quarantine in `plugin doctor`.
 * Multi-installable plugins must parameterize or assign distinct URIs per mount rather than
 * re-claiming a static URI.
 *
 * @example Declare an MCP App resource contribution
 * ```ts
 * import type { McpAppResourceContribution } from '@netscript/plugin-frontend-core';
 *
 * const resource: McpAppResourceContribution = {
 *   kind: 'mcp-app-resource',
 *   id: 'diagram-editor',
 *   apiMajor: 1,
 *   title: 'Interactive Diagram Editor',
 *   resourceUri: 'ui://acme-whiteboard/editor',
 *   htmlAssetExport: './mcp-apps/editor',
 *   _meta: {
 *     ui: {
 *       csp: { connectDomains: ['https://assets.example.com'] },
 *       permissions: { clipboardWrite: {} },
 *     },
 *   },
 *   procedureId: 'saveDiagram',
 *   owningService: 'whiteboard',
 * };
 * console.log(resource.resourceUri);
 * ```
 */
export interface McpAppResourceContribution extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'mcp-app-resource';
  /** Globally unique `ui://` MCP App resource URI. */
  readonly resourceUri: McpAppResourceUri;
  /**
   * Package-relative export pointing to a JS/TS module (`.ts`, `.mts`, `.tsx`, `.js`, `.mjs`, `.jsx`)
   * whose `default` export is the HTML document string (`export default "<!doctype html>..."`).
   * Raw `.html`/`.htm` export targets are rejected fail-closed.
   */
  readonly htmlAssetExport: ModuleRef;
  /** Optional resource-level MCP Apps security and rendering metadata (`_meta.ui`). */
  readonly _meta?: McpAppResourceMeta;
  /** Optional contract procedure name bound to this resource. */
  readonly procedureId?: string;
  /** Optional service owning {@linkcode procedureId}. */
  readonly owningService?: string;
  /** Optional portable metadata; verified fail-closed against unredacted secrets. */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/**
 * Maps each `app` kind to its contribution interface.
 *
 * @example Look up a kind's interface
 * ```ts
 * import type { AppContributionKindMap } from '@netscript/plugin-frontend-core';
 *
 * type Island = AppContributionKindMap['island'];
 * const spec: Island['moduleSpec'] = './frontend/islands/job-table';
 * console.log(spec);
 * ```
 */
export interface AppContributionKindMap {
  /** Pages. */
  readonly route: RouteContribution;
  /** Typed zone views. */
  readonly zone: ZoneContribution;
  /** Schema-driven descriptors. */
  readonly descriptor: AppDescriptorContribution;
  /** Client islands. */
  readonly island: IslandContribution;
  /** Navigation entries. */
  readonly nav: NavContribution;
  /** Gateway procedure requests. */
  readonly procedure: ProcedureContribution;
  /** A2UI v1.0 component and function catalogs. */
  readonly 'a2ui-catalog': A2uiCatalogContribution;
  /** Sandboxed `ui://` MCP App HTML resources. */
  readonly 'mcp-app-resource': McpAppResourceContribution;
}

/**
 * The closed list of `app` contribution kinds.
 *
 * @example Register a renderer for every kind
 * ```ts
 * import { APP_CONTRIBUTION_KINDS } from '@netscript/plugin-frontend-core';
 *
 * console.log(APP_CONTRIBUTION_KINDS.length); // 8
 * ```
 */
export const APP_CONTRIBUTION_KINDS = [
  'route',
  'zone',
  'descriptor',
  'island',
  'nav',
  'procedure',
  'a2ui-catalog',
  'mcp-app-resource',
] as const;

/**
 * One `app` contribution kind.
 *
 * @example One `app` kind
 * ```ts
 * import type { AppContributionKind } from '@netscript/plugin-frontend-core';
 *
 * const kind: AppContributionKind = 'descriptor';
 * console.log(kind);
 * ```
 */
export type AppContributionKind = keyof AppContributionKindMap;

/**
 * Typed renderer registry a host populates at composition. Hosts resolve a renderer per kind
 * instead of switching over kinds. This package holds no renderers.
 *
 * @example A map-backed renderer registry
 * ```ts
 * import { APP_CONTRIBUTION_KINDS, type FrontendKindRegistry } from '@netscript/plugin-frontend-core';
 *
 * const renderers = new Map<string, string>();
 * const registry: FrontendKindRegistry<string> = {
 *   register: (kind, renderer) => void renderers.set(kind, renderer),
 *   resolve: (kind) => renderers.get(kind),
 * };
 * for (const kind of APP_CONTRIBUTION_KINDS) registry.register(kind, `${kind}-renderer`);
 * console.log(registry.resolve('nav')); // nav-renderer
 * ```
 */
export interface FrontendKindRegistry<TRenderer> {
  /**
   * Register the renderer for one kind.
   *
   * @param kind The `app` kind.
   * @param renderer The host's renderer for that kind.
   */
  register<K extends AppContributionKind>(kind: K, renderer: TRenderer): void;
  /**
   * Resolve the renderer for a kind.
   *
   * @param kind The kind read from a contribution.
   * @returns The registered renderer, or `undefined` for an unknown kind.
   */
  resolve(kind: string): TRenderer | undefined;
}

import { assertEquals } from '@std/assert';
import type {
  NetScriptMcpUiResourceCsp,
  NetScriptMcpUiResourceMeta,
  NetScriptMcpUiResourcePermissions,
} from '../../contracts/src/mcp/ui-resources.ts';
import type { ConcreteRedactedSecretHandle } from '../../ai/src/a2ui/domain/security.ts';
import {
  type A2uiCatalogUri,
  APP_CONTRIBUTION_KINDS,
  APP_NAV_ZONE_IDS,
  APP_ZONE_IDS,
  type AppContributionEnvelope,
  type AppContributionKind,
  type AppContributionKindMap,
  type AppNavZoneId,
  type AppZoneContextMap,
  type AppZoneId,
  type ContributionEnvelope,
  type FrontendKindRegistry,
  type MCP_APP_CSP_KEYS,
  type MCP_APP_PERMISSION_KEYS,
  type McpAppResourceCsp,
  type McpAppResourcePermissions,
  type McpAppResourceUiMeta,
  type McpAppResourceUri,
  type NS_UI_WIDGET_HINTS,
  type NsUiWidgetHint,
  type PLUGIN_HEALTH_STATUSES,
  type PluginHealthStatus,
  type PortableRouteDataContext,
  type RedactedSecretHandle,
  type ZoneContribution,
  type ZoneDataLoader,
} from '../mod.ts';
import type { Equals } from './fixtures.ts';

const zoneIdsAreClosed: Equals<(typeof APP_ZONE_IDS)[number], keyof AppZoneContextMap> = true;
const zoneIdAlias: Equals<AppZoneId, keyof AppZoneContextMap> = true;
const navZonesAreClosed: Equals<(typeof APP_NAV_ZONE_IDS)[number], AppNavZoneId> = true;
const kindsAreClosed: Equals<(typeof APP_CONTRIBUTION_KINDS)[number], AppContributionKind> = true;
const kindMapIsDiscriminated: Equals<
  AppContributionKindMap[AppContributionKind]['kind'],
  AppContributionKind
> = true;
const widgetsAreClosed: Equals<(typeof NS_UI_WIDGET_HINTS)[number], NsUiWidgetHint> = true;
const healthIsClosed: Equals<(typeof PLUGIN_HEALTH_STATUSES)[number], PluginHealthStatus> = true;
const zoneIdIsNotWidened: Equals<AppZoneId, string> = false;
const catalogUriIsNotWidened: Equals<A2uiCatalogUri, string> = false;
const resourceUriIsNotWidened: Equals<McpAppResourceUri, string> = false;
const cspKeysAreClosed: Equals<(typeof MCP_APP_CSP_KEYS)[number], keyof McpAppResourceCsp> = true;
const permissionKeysAreClosed: Equals<
  (typeof MCP_APP_PERMISSION_KEYS)[number],
  keyof McpAppResourcePermissions
> = true;
const contractsCspCompatible: NetScriptMcpUiResourceCsp extends McpAppResourceCsp ? true : false =
  true;
const contractsPermissionsCompatible: NetScriptMcpUiResourcePermissions extends
  McpAppResourcePermissions ? true : false = true;
const contractsUiMetaCompatible: NetScriptMcpUiResourceMeta extends McpAppResourceUiMeta ? true
  : false = true;
const concreteSecretHandleMatchesAi: Equals<RedactedSecretHandle, ConcreteRedactedSecretHandle> =
  true;
const appEnvelopeIsSpineEnvelope: AppContributionEnvelope extends ContributionEnvelope ? true
  : false = true;
// A zone loader receives exactly the context its zone declares.
const loaderIsTyped: Equals<
  Parameters<ZoneDataLoader<'run.detail.panels/v1'>>[0],
  AppZoneContextMap['run.detail.panels/v1']
> = true;
// A zone contribution's zone is narrowed by its type parameter.
const zoneIsNarrowed: Equals<ZoneContribution<'nav.spaces/v1'>['zone'], 'nav.spaces/v1'> = true;
// The portable loader context is framework-free: three fields, standard URL.
const loaderContextKeys: Equals<keyof PortableRouteDataContext, 'url' | 'params' | 'state'> = true;

Deno.test('surface: app vocabularies are const-derived, closed, and never widened to string', () => {
  assertEquals(
    [
      zoneIdsAreClosed,
      zoneIdAlias,
      navZonesAreClosed,
      kindsAreClosed,
      kindMapIsDiscriminated,
      widgetsAreClosed,
      healthIsClosed,
      cspKeysAreClosed,
      permissionKeysAreClosed,
      contractsCspCompatible,
      contractsPermissionsCompatible,
      contractsUiMetaCompatible,
      concreteSecretHandleMatchesAi,
      appEnvelopeIsSpineEnvelope,
      loaderIsTyped,
      zoneIsNarrowed,
      loaderContextKeys,
    ],
    Array(17).fill(true),
  );
  assertEquals([zoneIdIsNotWidened, catalogUriIsNotWidened, resourceUriIsNotWidened], [
    false,
    false,
    false,
  ]);
  assertEquals([...APP_CONTRIBUTION_KINDS], [
    'route',
    'zone',
    'descriptor',
    'island',
    'nav',
    'procedure',
    'a2ui-catalog',
    'mcp-app-resource',
  ]);
  const renderers = new Map<string, string>();
  const registry: FrontendKindRegistry<string> = {
    register: (kind, renderer) => void renderers.set(kind, renderer),
    resolve: (kind) => renderers.get(kind),
  };
  registry.register('a2ui-catalog', 'a2ui-renderer');
  registry.register('mcp-app-resource', 'mcp-app-renderer');
  assertEquals(registry.resolve('a2ui-catalog'), 'a2ui-renderer');
  assertEquals(registry.resolve('mcp-app-resource'), 'mcp-app-renderer');
  for (const id of [...APP_ZONE_IDS, ...APP_NAV_ZONE_IDS]) {
    assertEquals(/\/v[1-9][0-9]*$/.test(id), true, id);
  }
});

const PACKAGE_ROOT = new URL('..', import.meta.url);

/** Every published `.ts` source path, relative to the package root; `tests/` is skipped. */
async function publishedSources(directory: URL = PACKAGE_ROOT, prefix = ''): Promise<string[]> {
  const paths: string[] = [];
  for await (const entry of Deno.readDir(directory)) {
    const path = `${prefix}${entry.name}`;
    if (entry.isDirectory && entry.name !== 'tests') {
      paths.push(...await publishedSources(new URL(`${entry.name}/`, directory), `${path}/`));
    } else if (entry.isFile && entry.name.endsWith('.ts')) {
      paths.push(path);
    }
  }
  return paths.sort();
}

const FORBIDDEN_SPECIFIERS = [
  /['"](?:npm:|jsr:)?fresh(?:@|\/|['"])/,
  /['"](?:jsr:)?@fresh\//,
  /['"](?:npm:)?preact(?:@|\/|['"])/,
  /['"](?:npm:)?@preact\//,
  /['"](?:npm:)?vite(?:@|\/|['"])/,
  /['"](?:jsr:)?@netscript\/fresh(?:-ui)?(?:@|\/|['"])/,
];
/** A module-level `zod` import or re-export. JSDoc examples (`* import ...`) do not match. */
const MODULE_LEVEL_ZOD =
  /^\s*(?:import|export)\b[^;]*['"](?:npm:)?zod(?:@[^'"]*)?(?:\/[^'"]*)?['"]/m;

Deno.test('surface: the package imports no renderer or framework and never ships zod', async () => {
  const config = JSON.parse(await Deno.readTextFile(new URL('deno.json', PACKAGE_ROOT))) as {
    imports: Record<string, string>;
  };
  assertEquals(Object.keys(config.imports).sort(), [
    '@netscript/devtools-core',
    '@standard-schema/spec',
    '@std/assert',
    'zod',
  ]);

  const offenders: string[] = [];
  const sources = await publishedSources();
  for (const path of sources) {
    const source = await Deno.readTextFile(new URL(path, PACKAGE_ROOT));
    for (const pattern of FORBIDDEN_SPECIFIERS) {
      if (pattern.test(source)) offenders.push(`${path} ${pattern}`);
    }
    if (MODULE_LEVEL_ZOD.test(source)) offenders.push(`${path} zod`);
    if (/\bDeno\./.test(source)) offenders.push(`${path} Deno.*`);
  }
  assertEquals(sources.includes('mod.ts'), true);
  assertEquals(offenders, []);
});

Deno.test('negative control: the scans flag forbidden specifiers and a module-level zod re-export', () => {
  const sample = "import { App } from 'fresh';\nexport { z } from 'zod';\n";
  assertEquals(FORBIDDEN_SPECIFIERS.filter((pattern) => pattern.test(sample)).length, 1);
  assertEquals(MODULE_LEVEL_ZOD.test(sample), true);
  assertEquals(MODULE_LEVEL_ZOD.test(" * import { z } from 'zod';"), false);
});

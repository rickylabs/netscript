import { assertEquals } from '@std/assert';
import {
  type ContributionEnvelope,
  type DEVTOOLS_KINDS,
  type DEVTOOLS_LINK_TARGETS,
  type DEVTOOLS_UI_NODE_KINDS,
  DEVTOOLS_ZONE_IDS,
  type DevToolsKind,
  type DevToolsLink,
  type DevToolsUiNode,
  type DevToolsZone,
  type DevToolsZoneContextMap,
  type DevToolsZoneId,
  resolveZoneTarget,
} from '../mod.ts';
import type { Equals } from './fixtures.ts';

// Closed unions are const-derived and exactly equal to the types consumers program against.
const zoneIdsAreClosed: Equals<(typeof DEVTOOLS_ZONE_IDS)[number], keyof DevToolsZoneContextMap> =
  true;
const uiNodeKindsAreClosed: Equals<
  (typeof DEVTOOLS_UI_NODE_KINDS)[number],
  DevToolsUiNode['kind']
> = true;
const linkTargetsAreClosed: Equals<(typeof DEVTOOLS_LINK_TARGETS)[number], DevToolsLink['target']> =
  true;
const kindsAreClosed: Equals<(typeof DEVTOOLS_KINDS)[number], DevToolsKind> = true;
const zoneIdIsNotWidened: Equals<DevToolsZoneId, string> = false;
const zoneAliasMatches: Equals<DevToolsZone, DevToolsZoneId> = true;
// The envelope validates no payload: it stays `readonly unknown[]`.
const payloadIsUnknown: Equals<ContributionEnvelope['contributions'], readonly unknown[]> = true;

Deno.test('surface: closed vocabularies are const-derived and never widened to string', () => {
  assertEquals(
    [
      zoneIdsAreClosed,
      uiNodeKindsAreClosed,
      linkTargetsAreClosed,
      kindsAreClosed,
      payloadIsUnknown,
      zoneAliasMatches,
    ],
    [true, true, true, true, true, true],
  );
  assertEquals(zoneIdIsNotWidened, false);
  for (const id of DEVTOOLS_ZONE_IDS) assertEquals(/\/v[1-9][0-9]*$/.test(id), true, id);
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

Deno.test('surface: the package declares and imports no Fresh, Preact, Vite, or fresh-ui dependency', async () => {
  const config = JSON.parse(await Deno.readTextFile(new URL('deno.json', PACKAGE_ROOT))) as {
    imports: Record<string, string>;
  };
  assertEquals(Object.keys(config.imports).sort(), ['@standard-schema/spec', '@std/assert']);

  const offenders: string[] = [];
  const sources = await publishedSources();
  for (const path of sources) {
    const source = await Deno.readTextFile(new URL(path, PACKAGE_ROOT));
    for (const pattern of FORBIDDEN_SPECIFIERS) {
      if (pattern.test(source)) offenders.push(`${path} ${pattern}`);
    }
    if (/\bDeno\./.test(source)) offenders.push(`${path} Deno.*`);
  }
  assertEquals(sources.includes('mod.ts'), true);
  assertEquals(offenders, []);
});

Deno.test('negative control: the dependency scan flags a forbidden specifier', () => {
  const sample = "import { App } from 'fresh';\nimport { h } from 'npm:preact@10';";
  assertEquals(FORBIDDEN_SPECIFIERS.filter((pattern) => pattern.test(sample)).length, 2);
});

Deno.test('notifications.console/v1: present in DEVTOOLS_ZONE_IDS and diagnoses unknown-zone on older hosts', () => {
  assertEquals(
    (DEVTOOLS_ZONE_IDS as readonly string[]).includes('notifications.console/v1'),
    true,
  );
  // Older host whose closed vocabulary predates notifications.console/v1 degrades safely
  const legacyVocabulary = DEVTOOLS_ZONE_IDS.filter((z) => z !== 'notifications.console/v1');
  const legacyResolution = resolveZoneTarget('notifications.console/v1', {
    vocabulary: legacyVocabulary,
    zones: legacyVocabulary.map((id) => ({ id })),
  });
  assertEquals(legacyResolution.outcome, 'diagnosed');
  if (legacyResolution.outcome === 'diagnosed') {
    assertEquals(legacyResolution.diagnosis.state, 'unknown-zone');
  }
});

import { assertEquals, assertThrows } from '@std/assert';
import {
  FRESH_UI_RUNTIME_DEPENDENCY,
  LEGACY_REGISTRY_DEPENDENCY_REPAIRS,
  LEGACY_RUNTIME_DEPENDENCY_REPAIRS,
  POST_V1_COMPONENTS,
  POST_V1_SUPPORT,
} from './registry/post-v1-items.ts';
import legacyBaseline from './registry/legacy-v1.json' with { type: 'json' };
import { freshUiRegistryManifest } from '../registry.manifest.ts';
import { generatedThemes } from '../registry.theme-items.generated.ts';
import { TOKEN_PRESETS } from '../src/tokens/domain/token-presets.ts';
import { PREVIEW_TOKEN_FILES } from '../src/tokens/domain/token-output.ts';
import { FRESH_UI_PACKAGE_VERSION } from '../src/package-metadata.generated.ts';

/** Preserve every historical field, with only named runtime dependency repairs. */
function assertLegacyCompatibility(actual: Readonly<Record<string, unknown>>): void {
  // RFC 0027 retires these two v1 copies. Keep the historical snapshot intact.
  const retired = new Set(['chart-block', 'donut']);
  const baselineNames = new Set(Object.keys(legacyBaseline));
  const existing = Object.fromEntries(
    Object.entries(actual).filter(([name]) => baselineNames.has(name)),
  );
  // Historical fixture versions are independent of releases; compare their first-party pins today.
  // S6a adds syntax rendering; retain the historical fixture and declare only this reviewed delta.
  const repairs = new Set<string>(LEGACY_RUNTIME_DEPENDENCY_REPAIRS);
  const syntaxBaseline = {
    ...Object.fromEntries(
      Object.entries(legacyBaseline).filter(([name]) => !retired.has(name)).map((
        [name, item],
      ) => [name, {
        ...item,
        ...('registryDependencies' in item
          ? {
            registryDependencies: item.registryDependencies.filter((dep) => !retired.has(dep)),
          }
          : {}),
        ...('dependencies' in item
          ? {
            dependencies: item.dependencies.map((dependency) => {
              // The two v1 items that consumed Preact must move with the app catalog.
              if (
                (name === 'desktop-only' || name === 'render-ui') &&
                dependency === 'npm:preact@^10.29.8'
              ) return 'npm:preact@^11.2.0';
              return dependency.startsWith('jsr:@netscript/')
                ? dependency.replace('@0.0.0-fixture', `@${FRESH_UI_PACKAGE_VERSION}`)
                : dependency;
            }),
          }
          : {}),
      }]),
    ),
    'code-block': { ...legacyBaseline['code-block'], dependencies: ['npm:highlight.js@^11'] },
  };
  const expected = Object.fromEntries(
    Object.entries(syntaxBaseline).map(([name, item]) => [
      name,
      {
        ...item,
        ...(repairs.has(name)
          ? {
            dependencies: [
              ...('dependencies' in item ? item.dependencies : []),
              FRESH_UI_RUNTIME_DEPENDENCY,
            ],
          }
          : {}),
        ...(LEGACY_REGISTRY_DEPENDENCY_REPAIRS[name]
          ? {
            registryDependencies: [
              ...('registryDependencies' in item ? item.registryDependencies : []),
              ...LEGACY_REGISTRY_DEPENDENCY_REPAIRS[name],
            ],
          }
          : {}),
      },
    ]),
  );
  assertEquals<unknown>(existing, expected);
  const additions = Object.keys(actual).filter((name) => !baselineNames.has(name)).sort();
  const themes = TOKEN_PRESETS.map((preset) => `theme-${preset.id}`).filter((name) =>
    !baselineNames.has(name)
  );
  assertEquals(additions, [...themes, ...POST_V1_COMPONENTS, ...POST_V1_SUPPORT].sort());
}

Deno.test('JSON authoring preserves the legacy inventory except for the chart retirement and declared repairs', () => {
  const previewSources = new Set(legacyBaseline['theme-previews'].files.map((file) => file.source));
  const actual = Object.fromEntries(freshUiRegistryManifest.items.map((item) => [item.name, {
    name: item.name,
    kind: item.kind,
    files: item.name === 'theme-previews'
      ? item.files.filter((file) => previewSources.has(file.source))
      : item.files,
    ...(item.dependencies ? { dependencies: item.dependencies } : {}),
    ...(item.registryDependencies ? { registryDependencies: item.registryDependencies } : {}),
    ...(item.css ? { css: item.css } : {}),
    tags: item.tags,
  }]));
  assertLegacyCompatibility(actual);
  assertEquals(
    Object.values(actual).flatMap(({ name, dependencies }) =>
      (dependencies ?? []).filter((dep) => dep.startsWith('npm:preact@')).map((dep) => [name, dep])
    ).sort(),
    [
      'a2ui-surface',
      'desktop-only',
      'flow-diagram',
      'mcp-app-frame',
      'render-ui',
      'tool-approval-card',
    ]
      .map((name) => [name, 'npm:preact@^11.2.0']),
  );
  assertThrows(() =>
    assertLegacyCompatibility({
      ...actual,
      'desktop-only': {
        ...actual['desktop-only'],
        dependencies: actual['desktop-only'].dependencies?.map((dep) =>
          dep === 'npm:preact@^11.2.0' ? 'npm:preact@^10.29.8' : dep
        ),
      },
    })
  );
  const { button: _button, ...missing } = actual;
  assertEquals(_button.name, 'button');
  assertThrows(() => assertLegacyCompatibility(missing));
  assertThrows(() =>
    assertLegacyCompatibility({ ...actual, button: { ...actual.button, files: [] } })
  );
  assertThrows(() => assertLegacyCompatibility({ ...actual, 'unexpected-post-v1': actual.button }));
  assertThrows(() =>
    assertLegacyCompatibility({
      ...actual,
      'render-ui': {
        ...actual['render-ui'],
        dependencies: actual['render-ui'].dependencies?.filter((dependency) =>
          !dependency.startsWith('jsr:@netscript/ai@')
        ) ?? [],
      },
    })
  );
  assertThrows(() =>
    assertLegacyCompatibility({
      ...actual,
      'command-palette': { ...actual['command-palette'], dependencies: [] },
    })
  );
  assertThrows(() =>
    assertLegacyCompatibility({
      ...actual,
      'command-palette': { ...actual['command-palette'], registryDependencies: ['theme-seed'] },
    })
  );
  assertThrows(() =>
    assertLegacyCompatibility({
      ...actual,
      'code-block': {
        ...actual['code-block'],
        dependencies: actual['code-block'].dependencies?.filter((dependency) =>
          !dependency.startsWith('npm:highlight.js@')
        ) ?? [],
      },
    })
  );
  const { toggle: _toggle, ...missingAddition } = actual;
  assertEquals(_toggle.name, 'toggle');
  assertThrows(() => assertLegacyCompatibility(missingAddition));
});

Deno.test('authored themes match the token generator including files and preset metadata', () => {
  const authored = freshUiRegistryManifest.items.filter((item) =>
    generatedThemes.some((theme) => theme.name === item.name)
  );
  assertEquals(authored.length, generatedThemes.length);
  for (const theme of generatedThemes) {
    const item = authored.find((item) => item.name === theme.name)!;
    assertEquals(item.files, theme.files);
    assertEquals(item.registryDependencies, theme.registryDependencies);
    assertEquals(item.tags, theme.tags);
    assertEquals(item.css, theme.css);
    assertEquals(item.meta?.preset, theme.meta?.preset);
  }
});

Deno.test('authored theme previews track the token engine output list', () => {
  const previews = freshUiRegistryManifest.items.find((item) => item.name === 'theme-previews')!;
  assertEquals(
    previews.files,
    PREVIEW_TOKEN_FILES.map((file) => ({
      source: `registry/theme/${file}`,
      target: `static/${file}`,
    })),
  );
});

Deno.test('every internal dependency in authored registry tracks the package release version', () => {
  for (const item of freshUiRegistryManifest.items) {
    for (const dependency of item.dependencies ?? []) {
      if (!dependency.startsWith('jsr:@netscript/')) continue;
      assertEquals(dependency.split('@')[2].split('/')[0], FRESH_UI_PACKAGE_VERSION, item.name);
    }
  }
});

Deno.test('CodeBlock and Markdown share one highlight.js dependency range', () => {
  const dependency = (name: string) =>
    freshUiRegistryManifest.items.find((item) => item.name === name)
      ?.dependencies?.filter((value) => value.startsWith('npm:highlight.js@'));
  assertEquals(dependency('code-block'), ['npm:highlight.js@^11']);
  assertEquals(dependency('markdown'), dependency('code-block'));
});

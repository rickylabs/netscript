import { assertEquals } from '@std/assert';
import { join, toFileUrl } from '@std/path';

const TEMPLATE_PATH = new URL(
  '../../assets/app/routes/(design)/design/(_shared)/tokens.ts.template',
  import.meta.url,
);

const SHIPPED_MANIFEST_PATH = new URL(
  '../../../../../fresh-ui/registry/theme/tokens.json',
  import.meta.url,
);

async function loadRenderedModelModule(manifestJson: unknown) {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-design-tokens-model-' });
  const template = await Deno.readTextFile(TEMPLATE_PATH);
  const rendered = template
    .replace("'@app/assets/tokens.json'", "'./tokens.json'")
    .replace("'@app/lib/theme.ts'", "'./theme.ts'");
  await Deno.writeTextFile(join(dir, 'tokens.json'), JSON.stringify(manifestJson));
  await Deno.writeTextFile(
    join(dir, 'theme.ts'),
    'export function themeLabel(id: string): string { return id; }\n',
  );
  await Deno.writeTextFile(join(dir, 'tokens.ts'), rendered);
  const mod = await import(toFileUrl(join(dir, 'tokens.ts')).href) as {
    readonly deriveColorRamps: (
      tokens: readonly {
        readonly name: string;
        readonly type: string;
        readonly value: string;
        readonly cssVar: string;
        readonly path: readonly string[];
      }[],
    ) => readonly { readonly name: string; readonly steps: readonly { readonly name: string }[] }[];
    readonly createDesignTokenModel: (presetId: string) => {
      readonly colorRamps: readonly {
        readonly name: string;
        readonly steps: readonly { readonly name: string }[];
      }[];
    };
  };
  return { dir, mod };
}

Deno.test('/design/tokens derives color ramps dynamically from app tokens with known ramps first then alphabetical', async () => {
  const syntheticManifest = {
    version: 2,
    generatedBy: 'test',
    defaultPreset: 'studio-utility',
    // Deliberately omit the app-added ramps from manifest.ramps/allRamps to prove derivation uses tokens.
    ramps: [{ name: 'amber', steps: ['amber-1'] }],
    allRamps: [{ name: 'amber', steps: ['amber-1'] }],
    definitions: {},
    tokens: {
      'zircon-10': {
        type: 'color',
        value: '#112233',
        cssVar: '--ns-zircon-10',
        path: ['color', 'zircon', '10'],
      },
      'zircon-2': {
        type: 'color',
        value: '#ddeeff',
        cssVar: '--ns-zircon-2',
        path: ['color', 'zircon', '2'],
      },
      'amber-5': {
        type: 'color',
        value: '#f59e0b',
        cssVar: '--ns-amber-5',
        path: ['color', 'amber', '5'],
      },
      'cobalt-100': {
        type: 'color',
        value: '#1e3a8a',
        cssVar: '--ns-cobalt-100',
        path: ['color', 'cobalt', '100'],
      },
      'cobalt-2': {
        type: 'color',
        value: '#eff6ff',
        cssVar: '--ns-cobalt-2',
        path: ['color', 'cobalt', '2'],
      },
      'cobalt-10': {
        type: 'color',
        value: '#2563eb',
        cssVar: '--ns-cobalt-10',
        path: ['color', 'cobalt', '10'],
      },
      'gray-1': {
        type: 'color',
        value: '#ffffff',
        cssVar: '--ns-gray-1',
        path: ['color', 'gray', '1'],
      },
      'indigo-1': {
        type: 'color',
        value: '#eef2ff',
        cssVar: '--ns-indigo-1',
        path: ['color', 'indigo', '1'],
      },
      'red-4': {
        type: 'color',
        value: '#ef4444',
        cssVar: '--ns-red-4',
        path: ['color', 'red', '4'],
      },
      bg: {
        type: 'color',
        value: '#ffffff',
        cssVar: '--ns-bg',
        path: ['semantic', 'bg'],
      },
    },
    presets: {
      'studio-utility': {
        schemes: { light: {}, dark: {} },
      },
    },
  };

  const { dir, mod } = await loadRenderedModelModule(syntheticManifest);
  try {
    const model = mod.createDesignTokenModel('studio-utility');
    // Known ramps present (gray, red, amber) come first in canonical order;
    // app-added ramps (cobalt, indigo, zircon) follow alphabetically.
    assertEquals(
      model.colorRamps.map((ramp) => ramp.name),
      ['gray', 'red', 'amber', 'cobalt', 'indigo', 'zircon'],
    );
    assertEquals(
      model.colorRamps.find((ramp) => ramp.name === 'cobalt')!.steps.map((step) => step.name),
      ['cobalt-2', 'cobalt-10', 'cobalt-100'],
    );
    assertEquals(
      model.colorRamps.find((ramp) => ramp.name === 'zircon')!.steps.map((step) => step.name),
      ['zircon-2', 'zircon-10'],
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('/design/tokens orders active theme ramps first and places unused ramps after them', async () => {
  const shipped = JSON.parse(await Deno.readTextFile(SHIPPED_MANIFEST_PATH));
  const { dir, mod } = await loadRenderedModelModule(shipped);
  try {
    const defaultModel = mod.createDesignTokenModel(shipped.defaultPreset);
    assertEquals(
      defaultModel.colorRamps.map((ramp) => ramp.name),
      ['gray', 'copper', 'teal', 'slate', 'red', 'amber'],
    );
    assertEquals(defaultModel.colorRamps.length, shipped.ramps.length);

    const studioModel = mod.createDesignTokenModel('studio-utility');
    const names = studioModel.colorRamps.map((ramp) => ramp.name);
    assertEquals(names.length, shipped.allRamps.length);
    assertEquals(names.slice(0, 3), ['gray', 'paper', 'swiss-red']);
    const studioOwn = [
      'gray',
      'paper',
      'swiss-red',
      'red',
      'amber',
      'grass',
      'blue',
      'slate',
      'teal',
    ].filter((name) => names.includes(name));
    const rest = names.slice(studioOwn.length);
    assertEquals(names.slice(0, studioOwn.length), studioOwn);
    assertEquals(
      rest.includes('copper'),
      true,
      'copper stays in the manifest reference after the active theme ramps',
    );
    assertEquals(rest, [...rest].sort());
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

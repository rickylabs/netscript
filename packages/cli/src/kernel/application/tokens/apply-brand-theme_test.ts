import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertRejects,
  assertStringIncludes,
} from '@std/assert';
import { COMPONENT_FORMS, FORM_NAMES } from '@netscript/fresh-ui/token-config';
import { join } from '@std/path';
import { DenoFileSystem } from '../../adapters/runtime/file-system/deno-file-system.ts';
import { MemoryFileSystemAdapter } from '../../adapters/scaffold/memory-fs.ts';
import { FreshUiTokenEngine } from '../../adapters/tokens/fresh-ui-token-engine.ts';
import { PathContainmentError } from '../../domain/errors/path-containment-error.ts';
import { createUiThemeCommand } from '../../../public/features/ui/apply/theme-ui-command.ts';
import { applyUiPreset } from '../ui/v2/presets/apply-preset.ts';
import { applyBrandTheme } from './apply-brand-theme.ts';
import { buildAppTokens } from './build-app-tokens.ts';
import { checkAppTokens } from './check-app-tokens.ts';

async function loadPresetCss(preset: string): Promise<string> {
  return await Deno.readTextFile(
    new URL(`../../../../../fresh-ui/registry/theme/presets/${preset}.css`, import.meta.url),
  );
}

Deno.test('ui:theme rewrites only brand knobs, validates contrast, and preserves all non-brand tokens', async () => {
  const fs = new MemoryFileSystemAdapter();
  const baseCss = await loadPresetCss('studio-utility');
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/tokens.css', baseCss);
  await fs.writeFile('/app/assets/styles.css', '/* app styles */\n');
  const tokenEngine = new FreshUiTokenEngine();

  const result = await applyBrandTheme(
    { root: '/app', primary: '#2563eb', radius: 'soft', font: 'Plus Jakarta Sans' },
    { fs, tokenEngine },
  );
  assertEquals(result.dryRun, false);
  assertEquals(result.changed, true);
  assertEquals(result.target, 'assets/tokens.css');
  assertEquals(result.brand.contrast.failures, []);

  const updated = await fs.readFile('/app/assets/tokens.css');
  assert(updated.startsWith(baseCss.trimEnd()), 'Base tokens.css must be preserved verbatim');
  assertStringIncludes(updated, '/* netscript:brand-theme:start */');
  assertStringIncludes(updated, 'color-mix(in oklab, var(--ns-primary)');
  assertStringIncludes(updated, '--ns-radius-card: 20px;');
  assertStringIncludes(updated, "'Plus Jakarta Sans'");
  assertEquals(await fs.readFile('/app/assets/styles.css'), '/* app styles */\n');
  assertEquals(await fs.exists('/app/fresh-ui.lock.json'), false, 'Must not add a theme item');

  const check = await checkAppTokens({ root: '/app' }, { fs, tokenEngine });
  assertEquals(check.pass, true);
  assertEquals(check.report.failures, []);

  const second = await applyBrandTheme(
    { root: '/app', primary: '#2563eb', radius: 'soft', font: 'Plus Jakarta Sans' },
    { fs, tokenEngine },
  );
  assertEquals(second.changed, false);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), updated);
});

Deno.test('ui:theme accepts any brand color, takes a separate dark color and lists corrected shades', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/tokens.css', await loadPresetCss('studio-cloud'));
  const tokenEngine = new FreshUiTokenEngine();
  const run = async (...args: string[]): Promise<string> => {
    const lines: string[] = [];
    await createUiThemeCommand({
      installDependencies: { fs, tokenEngine },
      resolveUiAppRoot: () => Promise.resolve('/app'),
      print: (line) => lines.push(line),
    }).parse(args);
    return lines.join('\n');
  };

  const payload = JSON.parse(await run('--primary', '#ffd400', '--json'));
  assertEquals(payload.lightPrimary, '#ffd400');
  assertEquals(payload.darkPrimary, '#ffd400');
  assertEquals(payload.contrast.failures, []);
  const ring = payload.adjustments.find((row: { role: string }) => row.role === 'ring');
  assertEquals([ring.scheme, ring.requested, ring.minimum], ['light', '#ffd400', 3]);

  const text = await run('--primary', '#ffd400', '--primary-dark', '#7c3aed');
  assertStringIncludes(text, 'primary: light #ffd400 (fg ');
  assertStringIncludes(text, 'dark #7c3aed (fg ');
  assertStringIncludes(text, `- [light] --ns-ring: ${ring.applied} instead of #ffd400 (3:1)`);
  assertEquals((await checkAppTokens({ root: '/app' }, { fs, tokenEngine })).pass, true);

  const surfacePayload = JSON.parse(
    await run('--gray', 'sand', '--tint', 'high', '--ground', 'tinted', '--json'),
  );
  assertEquals([surfacePayload.gray, surfacePayload.tint, surfacePayload.ground], [
    'sand',
    'high',
    'tinted',
  ]);
  assertEquals(surfacePayload.settings, {
    primary: '#ffd400',
    'primary-dark': '#7c3aed',
    gray: 'sand',
    tint: 'high',
    ground: 'tinted',
  });
  assertEquals(surfacePayload.contrast.failures, []);

  const surfaceText = await run('--gray', 'hue-140', '--ground', 'deep');
  assertStringIncludes(surfaceText, 'gray: hue-140');
  assertStringIncludes(surfaceText, 'tint: high');
  assertStringIncludes(surfaceText, 'ground: deep');
  assertStringIncludes(surfaceText, 'kept from earlier runs: primary, primary-dark, tint');
  assertEquals((await checkAppTokens({ root: '/app' }, { fs, tokenEngine })).pass, true);

  await assertRejects(() => run('--gray', 'hue-360'), Error, 'Invalid --gray');
  await assertRejects(() => run('--tint', 'strong'), Error, 'Invalid --tint');
  await assertRejects(() => run('--ground', 'dark'), Error, 'Invalid --ground');
});

Deno.test('ui:theme agrees with tokens check on terminal preset, exposes *PrimaryFg in --json, and rejects unsafe fonts', async () => {
  const fs = new MemoryFileSystemAdapter();
  const terminalCss = await loadPresetCss('terminal');
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/tokens.css', terminalCss);
  const tokenEngine = new FreshUiTokenEngine();

  // F5: terminal + --primary #2563eb passes both ui:theme and tokens check with 0 failures
  await applyBrandTheme({ root: '/app', primary: '#2563eb' }, { fs, tokenEngine });
  const check = await checkAppTokens({ root: '/app' }, { fs, tokenEngine });
  assertEquals(check.pass, true);
  assertEquals(check.report.failures, []);

  // A role of the application that refers to the brand color takes the closest passing shade.
  const coupled =
    `${terminalCss}\n[data-theme='terminal'][data-scheme='dark'] {\n  --ns-terminal-key-bg: #3b4252;\n  --ns-terminal-key-fg: var(--ns-primary);\n}\n`;
  await fs.writeFile('/app/assets/tokens.css', coupled);
  const corrected = await applyBrandTheme({ root: '/app', primary: '#2563eb' }, {
    fs,
    tokenEngine,
  });
  assertEquals(
    corrected.brand.adjustments.some(({ role }) => role === 'terminal-key-fg'),
    true,
  );
  assertEquals((await checkAppTokens({ root: '/app' }, { fs, tokenEngine })).pass, true);

  // Two grounds without a common passing color refuse with zero writes.
  const unsolvable = coupled.replace(
    '--ns-terminal-key-bg: #3b4252;',
    '--ns-terminal-key: #000000;\n  --ns-terminal-key-bg: #ffffff;\n  --ns-terminal-key-hover: #777777;',
  );
  await fs.writeFile('/app/assets/tokens.css', unsolvable);
  await assertRejects(
    () => applyBrandTheme({ root: '/app', primary: '#2563eb' }, { fs, tokenEngine }),
    Error,
    'terminal-key-fg',
  );
  assertEquals(await fs.readFile('/app/assets/tokens.css'), unsolvable);

  // F12 + F8 + --dry-run on CLI command
  const studioCss = await loadPresetCss('studio-utility');
  await fs.writeFile('/app/assets/tokens.css', studioCss);
  const lines: string[] = [];
  const cmd = createUiThemeCommand({
    installDependencies: { fs, tokenEngine },
    resolveUiAppRoot: () => Promise.resolve('/app'),
    print: (line) => lines.push(line),
  });
  await cmd.parse(['--primary', '#2563eb', '--radius', 'default', '--dry-run', '--json']);
  const payload = JSON.parse(lines.join('\n'));
  assertEquals(payload.dryRun, true);
  assertEquals(payload.changed, true);
  assertEquals(payload.lightPrimary, '#2563eb');
  assertEquals(typeof payload.lightPrimaryFg, 'string');
  assertEquals(typeof payload.darkPrimaryFg, 'string');
  assertEquals(payload.contrast.advisory, true);
  assertEquals(payload.contrast.failures, []);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), studioCss);

  await assertRejects(
    () => cmd.parse(['--font', 'Inter\\']),
    Error,
    'Invalid --font',
  );
  assertEquals(await fs.readFile('/app/assets/tokens.css'), studioCss);

  await assertRejects(
    () => cmd.parse(['--radius', 'round']),
    Error,
    'sharp, default, soft',
  );

  // Quoted multi-word font stacks work cleanly via CLI --font.
  const quotedLines: string[] = [];
  const quotedCmd = createUiThemeCommand({
    installDependencies: { fs, tokenEngine },
    resolveUiAppRoot: () => Promise.resolve('/app'),
    print: (line) => quotedLines.push(line),
  });
  await quotedCmd.parse(['--font', '"Fira Code", monospace', '--dry-run', '--json']);
  const quotedPayload = JSON.parse(quotedLines.join('\n'));
  assertEquals(quotedPayload.font, "'Fira Code', monospace");

  // Pre-existing app-region conflict does not block valid ui:theme branding; CLI prints the exact
  // same `cannot verify` line as `tokens check` and warns that `tokens check` will fail until moved/removed.
  await fs.writeFile(
    '/app/assets/tokens.css',
    `${studioCss}\nbody { --ns-primary-fg: #3a3a3a; }\n`,
  );
  const checkBefore = await checkAppTokens({ root: '/app' }, { fs, tokenEngine });
  const warnLines: string[] = [];
  const warnCmd = createUiThemeCommand({
    installDependencies: { fs, tokenEngine },
    resolveUiAppRoot: () => Promise.resolve('/app'),
    print: (line) => warnLines.push(line),
  });
  await warnCmd.parse(['--primary', '#2563eb', '--dry-run']);
  const warnOutput = warnLines.join('\n');
  assertStringIncludes(
    warnOutput,
    'in the static check. Check the rendered contrast in the browser.',
  );
  assertStringIncludes(warnOutput, 'warning:');
  assertStringIncludes(
    warnOutput,
    '`netscript tokens check` fails until these are fixed:',
  );
  assertStringIncludes(
    warnOutput,
    '`tokens/semantic.tokens.json` followed by `netscript tokens build`',
  );
  assertStringIncludes(warnOutput, checkBefore.report.failures[0].reason!);

  // P2-B decoy in app CSS behaves identically to a clean studio-utility app.
  await fs.writeFile(
    '/app/assets/tokens.css',
    `${studioCss}\n:root,\n[data-theme='marketing'] {\n  --brand-hero: #ff5500;\n}\n`,
  );
  const decoyTheme = await applyBrandTheme(
    { root: '/app', primary: '#2563eb', dryRun: true },
    { fs, tokenEngine },
  );
  assertEquals(decoyTheme.brand.contrast.failures, []);
  assertStringIncludes(
    decoyTheme.brand.css,
    "[data-theme='studio'][data-flavor='utility']:not([data-scheme='dark'])",
  );

  // Disagreement between tokens.config.json and assets/theme-preset.json fails closed with zero writes.
  await fs.writeFile('/app/assets/tokens.css', studioCss);
  await fs.writeFile(
    '/app/tokens.config.json',
    JSON.stringify({ version: 1, preset: 'studio-utility' }),
  );
  await fs.writeFile('/app/assets/theme-preset.json', JSON.stringify({ id: 'ns-one' }));
  await assertRejects(
    () => applyBrandTheme({ root: '/app', primary: '#2563eb' }, { fs, tokenEngine }),
    Error,
    'Preset configuration mismatch',
  );
  assertEquals(await fs.readFile('/app/assets/tokens.css'), studioCss);
});

Deno.test('tokens build and ui:apply --preset preserve ui:theme brand blocks and app-owned CSS, refusing mismatch without --force', async () => {
  const fs = new MemoryFileSystemAdapter();
  const studioCss = await loadPresetCss('studio-utility');
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/tokens.css', studioCss);
  await fs.writeFile(
    '/app/tokens.config.json',
    JSON.stringify({ version: 1, preset: 'studio-utility' }),
  );
  const tokenEngine = new FreshUiTokenEngine();

  // 1. ui:theme followed by tokens build keeps the brand block intact.
  await applyBrandTheme({ root: '/app', primary: '#2563eb', radius: 'soft' }, { fs, tokenEngine });
  const brandedCss = await fs.readFile('/app/assets/tokens.css');
  assertStringIncludes(brandedCss, '/* netscript:brand-theme:start */');

  await buildAppTokens({ root: '/app' }, { fs, tokenEngine });
  const afterBuild = await fs.readFile('/app/assets/tokens.css');
  assertEquals(
    (afterBuild.match(/\/\* netscript:brand-theme:start \*\//g) ?? []).length,
    1,
    'tokens build must keep the ui:theme brand block',
  );
  assertStringIncludes(afterBuild, '--ns-primary: #2563eb;');
  assertStringIncludes(afterBuild, '--ns-radius-card: 20px;');

  // 2. Managed-marker file preserves everything app-owned after the managed end marker on tokens build.
  const managedWithAppCss =
    `/* netscript:managed-tokens:start */\n${studioCss.trimEnd()}\n/* netscript:managed-tokens:end */\n\n:root { --app-custom-banner: #123456; }\n`;
  await fs.writeFile('/app/assets/tokens.css', managedWithAppCss);
  await buildAppTokens({ root: '/app' }, { fs, tokenEngine });
  const afterManagedBuild = await fs.readFile('/app/assets/tokens.css');
  assertStringIncludes(afterManagedBuild, '/* netscript:managed-tokens:start */');
  assertStringIncludes(afterManagedBuild, '--app-custom-banner: #123456;');

  // 3. Rebuilding a different preset when a brand block exists refuses without --force (zero writes)
  //    and warns + overwrites when --force is set.
  await fs.writeFile('/app/assets/tokens.css', brandedCss);
  await assertRejects(
    () => buildAppTokens({ root: '/app', preset: 'ns-one' }, { fs, tokenEngine }),
    Error,
    '--force',
  );
  assertEquals(await fs.readFile('/app/assets/tokens.css'), brandedCss);

  const forced = await buildAppTokens(
    { root: '/app', preset: 'ns-one', force: true },
    { fs, tokenEngine },
  );
  assertEquals((forced.warnings ?? []).length, 1);
  assertStringIncludes(forced.warnings![0], '--force');

  // 4. ui:apply --preset refuses cross-preset loss of a brand block without recorded settings, and
  //    preserves it on the same preset. Recorded settings move to the new preset instead.
  await fs.writeFile('/app/components.json', '{}');
  await fs.writeFile('/app/assets/tokens.css', brandedCss);
  await fs.writeFile(
    '/app/tokens.config.json',
    JSON.stringify({ version: 1, preset: 'studio-utility' }),
  );
  await assertRejects(
    () =>
      applyUiPreset(
        { root: '/app', preset: 'ns-one' },
        { fs, tokenEngine },
      ),
    Error,
    '--force',
  );
  assertEquals(await fs.readFile('/app/assets/tokens.css'), brandedCss);

  await applyUiPreset(
    { root: '/app', preset: 'studio-utility' },
    { fs, tokenEngine },
  );
  const afterSamePresetApply = await fs.readFile('/app/assets/tokens.css');
  assertEquals(
    (afterSamePresetApply.match(/\/\* netscript:brand-theme:start \*\//g) ?? []).length,
    1,
    'ui:apply --preset on matching preset must keep the ui:theme brand block',
  );
  assertStringIncludes(afterSamePresetApply, '--ns-primary: #2563eb;');
});

Deno.test('#2869: ui:theme rejects symlinked assets/tokens.css before any outside read or write', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-ui-theme-link-' });
  const root = join(dir, 'app');
  const outside = join(dir, 'outside');
  try {
    await Deno.mkdir(join(root, 'routes'), { recursive: true });
    await Deno.mkdir(join(root, 'assets'), { recursive: true });
    await Deno.mkdir(outside, { recursive: true });
    await Deno.writeTextFile(join(root, 'deno.json'), '{}');

    const secretCss = join(outside, 'secret.css');
    const baseCss = await loadPresetCss('studio-utility');
    await Deno.writeTextFile(secretCss, baseCss);
    await Deno.symlink(secretCss, join(root, 'assets', 'tokens.css'));

    const reads: string[] = [];
    const writes: string[] = [];
    const fs = new DenoFileSystem();
    const readFile = fs.readFile.bind(fs);
    const writeFile = fs.writeFile.bind(fs);
    fs.readFile = (path) => {
      reads.push(path);
      return readFile(path);
    };
    fs.writeFile = (path, content) => {
      writes.push(path);
      return writeFile(path, content);
    };

    const err = await assertRejects(() =>
      applyBrandTheme(
        { root, primary: '#2563eb' },
        { fs, tokenEngine: new FreshUiTokenEngine() },
      )
    );
    assertInstanceOf(err, PathContainmentError);
    assertEquals(err.violation, 'link-escape');
    assertEquals(reads.filter((p) => p.includes('tokens.css') || p.includes('secret.css')), []);
    assertEquals(writes, []);
    assertEquals(await Deno.readTextFile(secretCss), baseCss);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('ui:theme writes fontImports into assets/theme-preset.json, resets cleanly, and preserves them on tokens build', async () => {
  const fs = new MemoryFileSystemAdapter();
  const baseCss = await loadPresetCss('studio-cloud');
  const initialPreset = `${
    JSON.stringify(
      {
        version: 2,
        id: 'studio-cloud',
        language: 'studio',
        flavor: 'cloud',
        density: 'comfortable',
        sourceDensity: 'Comfortable',
      },
      null,
      2,
    )
  }\n`;
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/tokens.css', baseCss);
  await fs.writeFile('/app/assets/theme-preset.json', initialPreset);
  const tokenEngine = new FreshUiTokenEngine();
  const run = async (...args: string[]): Promise<string> => {
    const lines: string[] = [];
    await createUiThemeCommand({
      installDependencies: { fs, tokenEngine },
      resolveUiAppRoot: () => Promise.resolve('/app'),
      print: (line) => lines.push(line),
    }).throwErrors().parse(args);
    return lines.join('\n');
  };

  // Without own fonts, assets/theme-preset.json stays byte-for-byte unchanged.
  await run('--primary', '#2563eb');
  assertEquals(await fs.readFile('/app/assets/theme-preset.json'), initialPreset);

  // Applying catalog fonts writes exact resolved fontImports into theme-preset.json.
  const payload = JSON.parse(
    await run(
      '--body',
      'inter',
      '--heading',
      'newsreader',
      '--label-font',
      'space-mono',
      '--number-font',
      'geist-mono',
      '--json',
    ),
  );
  assertEquals(payload.settings, {
    primary: '#2563eb',
    body: 'inter',
    heading: 'newsreader',
    'label-font': 'space-mono',
    'number-font': 'geist-mono',
  });
  assertEquals([payload.body, payload.heading, payload.labelFont, payload.numberFont], [
    'inter',
    'newsreader',
    'space-mono',
    'geist-mono',
  ]);
  assertEquals(payload.fontImports, [
    'https://fonts.googleapis.com/css2?family=Geist+Mono:wght@300;400;500;600;700;800&display=swap',
    'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap',
    'https://fonts.googleapis.com/css2?family=Newsreader:wght@300;400;500;600;700;800&display=swap',
    'https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&display=swap',
  ]);
  const presetWithFonts = JSON.parse(await fs.readFile('/app/assets/theme-preset.json'));
  assertEquals(presetWithFonts.fontImports, payload.fontImports);

  // tokens build gives the same addresses again, whatever happened to the file that holds them.
  const presetFile = '/app/assets/theme-preset.json';
  const written = await fs.readFile(presetFile);
  await fs.writeFile(presetFile, JSON.stringify({ id: 'studio-cloud', fontImports: ['old.css'] }));
  await buildAppTokens({ root: '/app' }, { fs, tokenEngine });
  assertEquals(await fs.readFile(presetFile), written);
  await fs.remove(presetFile);
  await assertRejects(() => run('--body', 'figtree'), Error, 'Missing assets/theme-preset.json');
  await fs.writeFile(presetFile, written);

  // Text output prints the applied font roles.
  const textOut = await run('--heading', 'instrument-serif');
  assertStringIncludes(textOut, 'body: inter');
  assertStringIncludes(textOut, 'heading: instrument-serif');
  assertStringIncludes(textOut, 'label-font: space-mono');
  assertStringIncludes(textOut, 'number-font: geist-mono');

  // --font and --body set the same font, so the later one takes the place of the other.
  const stack = await run('--font', 'Plus Jakarta Sans');
  assertStringIncludes(stack, "font: 'Plus Jakarta Sans'");
  assert(!stack.includes('body: inter'));
  const again = JSON.parse(await run('--body', 'inter', '--json'));
  assertEquals([again.settings.body, again.settings.font], ['inter', undefined]);

  // An app from before this setting keeps its own loader, so the command says what to write there.
  assertStringIncludes(again.warnings.join(), 'Add a stylesheet link for each address');
  const loader = '/app/lib/theme.ts';
  const warn = async (code: string): Promise<string> => {
    await fs.writeFile(loader, code);
    return JSON.parse(await run('--body', 'inter', '--json')).warnings.join();
  };
  const old = 'return { fontImports: themeFontImports(configured.id) };';
  assertStringIncludes(await warn(old), 'In appTheme(), replace the property fontImports with:');
  assertStringIncludes(await warn(`// configured.fontImports ?? later\n${old}`), 'replace');
  assertEquals(await warn('for (const address of theme.fontImports) load(address);'), '');

  const designLoader = '/app/routes/(design)/design/(_shared)/theme.ts';
  await fs.writeFile(designLoader, 'return { fontImports: themeFontImports(id) };');
  assertStringIncludes(
    await warn('return configured.fontImports;'),
    'routes/(design)/design/(_shared)/theme.ts',
  );
  await fs.writeFile(
    designLoader,
    'return { fontImports: id === configured.id ? configured.fontImports : themeFontImports(id) };',
  );
  assertEquals(await warn('return configured.fontImports;'), '');

  // --font + --body is rejected with a clear message; unknown font ids list the catalog.
  await assertRejects(
    () => run('--font', 'Plus Jakarta Sans', '--body', 'figtree'),
    Error,
    'not both',
  );
  await assertRejects(
    () => run('--body', 'not-a-font'),
    Error,
    'Invalid --body "not-a-font": expected one of ',
  );

  // --reset removes fontImports from theme-preset.json and restores tokens.css.
  await run('--reset');
  assertEquals(await fs.readFile('/app/assets/theme-preset.json'), initialPreset);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), baseCss);
});

Deno.test('ui:theme supports sidebar, topbar, scheme, and errors, prints hints, and keeps app files unchanged without scheme', async () => {
  const fs = new MemoryFileSystemAdapter();
  const baseCss = await loadPresetCss('studio-cloud');
  const basePresetJson = JSON.stringify(
    {
      version: 2,
      id: 'studio-cloud',
      language: 'studio',
      flavor: 'cloud',
      density: 'comfortable',
    },
    null,
    2,
  ) + '\n';
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/tokens.css', baseCss);
  await fs.writeFile('/app/assets/theme-preset.json', basePresetJson);
  const oldAppShell =
    "const THEME_INIT_SCRIPT = `(function(){var t;try{t=localStorage.getItem('ns-theme')}catch(e){}if(t!=='light'&&t!=='dark'){t=matchMedia('(prefers-color-scheme:light)').matches?'light':'dark'}document.documentElement.setAttribute('data-scheme',t)})()`;\n";
  const oldThemeLib =
    'export function appTheme() { return { id: configured.id, preset: configured }; }\n';
  await fs.writeFile('/app/routes/_app.tsx', oldAppShell);
  await fs.writeFile('/app/lib/theme.ts', oldThemeLib);

  const tokenEngine = new FreshUiTokenEngine();
  const run = async (...args: string[]): Promise<string> => {
    const lines: string[] = [];
    await createUiThemeCommand({
      installDependencies: { fs, tokenEngine },
      resolveUiAppRoot: () => Promise.resolve('/app'),
      print: (line) => lines.push(line),
    }).parse(args);
    return lines.join('\n');
  };

  // Without --scheme, assets/theme-preset.json stays byte-for-byte identical.
  await run('--primary', '#0f7a5a', '--sidebar', 'dark', '--topbar', 'brand');
  assertEquals(await fs.readFile('/app/assets/theme-preset.json'), basePresetJson);
  assertEquals((await checkAppTokens({ root: '/app' }, { fs, tokenEngine })).pass, true);

  // Brand color close to error color prints a hint with the command to change it.
  const closeOut = await run('--primary', '#dc2626');
  assertStringIncludes(closeOut, 'may look alike');
  assertStringIncludes(closeOut, 'netscript ui:theme --errors magenta');

  // Switching errors to magenta resolves the closeness hint.
  const resolvedOut = await run('--errors', 'magenta');
  assert(
    !resolvedOut.includes('may look alike'),
    'hint clears once error color separates',
  );
  assertStringIncludes(resolvedOut, 'errors: magenta');

  // Setting --scheme writes theme-preset.json and prints a note for older _app.tsx without editing it.
  const schemeOut = await run('--scheme', 'dark');
  assertStringIncludes(schemeOut, 'start mode in assets/theme-preset.json to dark');
  assert(!schemeOut.includes('0 brand tokens'));
  assertStringIncludes(schemeOut, 'scheme: dark');
  assertStringIncludes(schemeOut, 'routes/_app.tsx does not read the start mode yet.');
  assertEquals(
    await fs.readFile('/app/routes/_app.tsx'),
    oldAppShell,
    '_app.tsx must not be edited',
  );
  assertEquals(
    await fs.readFile('/app/lib/theme.ts'),
    oldThemeLib,
    'lib/theme.ts must not be edited',
  );
  assertEquals(JSON.parse(await fs.readFile('/app/assets/theme-preset.json')).scheme, 'dark');

  // Once the app uses the updated templates, the note disappears.
  const newAppTemplate = await Deno.readTextFile(
    new URL('../../assets/app/routes/_app.tsx.template', import.meta.url),
  );
  const newThemeTemplate = await Deno.readTextFile(
    new URL('../../assets/app/lib/theme.ts.template', import.meta.url),
  );
  await fs.writeFile('/app/routes/_app.tsx', newAppTemplate);
  await fs.writeFile('/app/lib/theme.ts', newThemeTemplate);
  const updatedSchemeJson = JSON.parse(await run('--scheme', 'light', '--json'));
  assertEquals(updatedSchemeJson.settings.scheme, 'light');
  assertEquals(updatedSchemeJson.warnings, []);
  assertEquals(JSON.parse(await fs.readFile('/app/assets/theme-preset.json')).scheme, 'light');

  // Setting --scheme device removes the optional scheme field.
  await run('--scheme', 'device');
  assertEquals('scheme' in JSON.parse(await fs.readFile('/app/assets/theme-preset.json')), false);

  // Invalid values fail with expected lists.
  await assertRejects(() => run('--sidebar', 'glass'), Error, 'Invalid --sidebar');
  await assertRejects(() => run('--topbar', 'glass'), Error, 'Invalid --topbar');
  await assertRejects(() => run('--scheme', 'auto'), Error, 'Invalid --scheme');
  await assertRejects(() => run('--errors', 'purple'), Error, 'Invalid --errors');
});

Deno.test('_app.tsx template THEME_INIT_SCRIPT respects visitor choice over scheme and scheme over OS', async () => {
  const template = await Deno.readTextFile(
    new URL('../../assets/app/routes/_app.tsx.template', import.meta.url),
  );
  const match = template.match(/const THEME_INIT_SCRIPT =\s*`([^`]+)`;/);
  assert(match, 'THEME_INIT_SCRIPT constant must exist');
  const script = match[1];

  const evalInit = (options: {
    saved?: string | null;
    defaultScheme?: string | null;
    osLight: boolean;
  }): string | undefined => {
    let applied: string | undefined;
    const fn = new Function(
      'document',
      'localStorage',
      'matchMedia',
      script,
    );
    fn(
      {
        documentElement: {
          getAttribute: (name: string) =>
            name === 'data-default-scheme' ? (options.defaultScheme ?? null) : null,
          setAttribute: (name: string, value: string) => {
            if (name === 'data-scheme') applied = value;
          },
        },
      },
      { getItem: () => options.saved ?? null },
      () => ({ matches: options.osLight }),
    );
    return applied;
  };

  // Visitor choice always wins.
  assertEquals(evalInit({ saved: 'light', defaultScheme: 'dark', osLight: false }), 'light');
  assertEquals(evalInit({ saved: 'dark', defaultScheme: 'light', osLight: true }), 'dark');
  const settings = await Deno.readTextFile(
    new URL('../../assets/app/islands/SettingsForm.tsx.template', import.meta.url),
  );
  assertStringIncludes(settings, 'localStorage.setItem(APPEARANCE_KEY, appearance)');
  assert(!settings.includes('removeItem(APPEARANCE_KEY)'));
  assertEquals(evalInit({ saved: 'system', defaultScheme: 'dark', osLight: true }), 'light');
  assertEquals(evalInit({ saved: 'system', defaultScheme: 'light', osLight: false }), 'dark');
  assertEquals(evalInit({ saved: 'invalid', defaultScheme: 'dark', osLight: true }), 'dark');
  // Configured scheme wins over OS for a new visitor.
  assertEquals(evalInit({ defaultScheme: 'dark', osLight: true }), 'dark');
  assertEquals(evalInit({ defaultScheme: 'light', osLight: false }), 'light');
  // Without configured scheme (`device`), OS decides.
  assertEquals(evalInit({ osLight: true }), 'light');
  assertEquals(evalInit({ osLight: false }), 'dark');
});

Deno.test('ui:theme applies shape flags, keeps theme-preset.json density aligned, preserves it on tokens build, and resets cleanly', async () => {
  const fs = new MemoryFileSystemAdapter();
  const baseCss = await loadPresetCss('studio-cloud');
  const initialPreset = `${
    JSON.stringify(
      {
        version: 2,
        id: 'studio-cloud',
        language: 'studio',
        flavor: 'cloud',
        density: 'comfortable',
        sourceDensity: 'Comfortable',
      },
      null,
      2,
    )
  }\n`;
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/tokens.css', baseCss);
  const tokenEngine = new FreshUiTokenEngine();
  const run = async (...args: string[]): Promise<string> => {
    const lines: string[] = [];
    await createUiThemeCommand({
      installDependencies: { fs, tokenEngine },
      resolveUiAppRoot: () => Promise.resolve('/app'),
      print: (line) => lines.push(line),
    }).throwErrors().parse(args);
    return lines.join('\n');
  };

  // Without the file that sets data-density, a mixed edit must not write just the charts or CSS.
  await assertRejects(
    () => run('--chart', 'time=bars', '--density', 'airy'),
    Error,
    'Missing assets/theme-preset.json',
  );
  assertEquals(await fs.readFile('/app/assets/tokens.css'), baseCss);
  assertEquals(await fs.exists('/app/lib/theme/settings.ts'), false);
  assertEquals(await fs.exists('/app/components.json'), false);
  await fs.writeFile('/app/assets/theme-preset.json', initialPreset);

  // Applying shape settings without --density leaves theme-preset.json byte-for-byte unchanged.
  const withoutDensity = JSON.parse(
    await run('--corners', 'large', '--button-corners', 'round', '--borders', 'thick', '--json'),
  );
  assertEquals(withoutDensity.settings.corners, 'large');
  assertEquals(withoutDensity.settings['button-corners'], 'round');
  assertEquals(withoutDensity.settings.borders, 'thick');
  assertEquals(await fs.readFile('/app/assets/theme-preset.json'), initialPreset);

  // Applying --density updates density in theme-preset.json so <html data-density> matches.
  const full = JSON.parse(
    await run(
      '--card-corners',
      'sharp',
      '--field-corners',
      'small',
      '--density',
      'airy',
      '--shadows',
      'offset',
      '--lines',
      'ink',
      '--json',
    ),
  );
  assertEquals(full.settings.density, 'airy');
  assertEquals(full.settings.shadows, 'offset');
  assertEquals(full.settings.lines, 'ink');
  assertEquals(full.contrast.failures, []);
  assertEquals(JSON.parse(await fs.readFile('/app/assets/theme-preset.json')).density, 'airy');

  // tokens build preserves the brand block and the density in theme-preset.json.
  await buildAppTokens({ root: '/app' }, { fs, tokenEngine });
  assertEquals(JSON.parse(await fs.readFile('/app/assets/theme-preset.json')).density, 'airy');

  // Text output prints applied shape settings.
  const textOut = await run('--borders', 'medium');
  assertStringIncludes(textOut, 'corners: large');
  assertStringIncludes(textOut, 'card-corners: sharp');
  assertStringIncludes(textOut, 'button-corners: round');
  assertStringIncludes(textOut, 'field-corners: small');
  assertStringIncludes(textOut, 'density: airy');
  assertStringIncludes(textOut, 'shadows: offset');
  assertStringIncludes(textOut, 'borders: medium');
  assertStringIncludes(textOut, 'lines: ink');

  // --corners + --radius together is an error; invalid values list accepted values.
  for (const corners of ['large', '']) {
    await assertRejects(
      () => run('--corners', corners, '--radius', 'soft'),
      Error,
      'Choose either --corners or --radius, not both.',
    );
  }
  for (const name of ['corners', 'card-corners', 'button-corners', 'field-corners', 'radius']) {
    const flag = `--${name}`;
    await assertRejects(() => run(`${flag}=`), Error, `Invalid ${flag}`);
    await assertRejects(() => run(flag, ''), Error, `Invalid ${flag}`);
  }
  await assertRejects(() => run('--corners', 'pill'), Error, 'sharp, small, medium, large, round');
  await assertRejects(
    () => run('--density', 'tight'),
    Error,
    'dense, compact, comfortable, chunky, airy',
  );
  await assertRejects(
    () => run('--shadows', 'hard'),
    Error,
    'none, menus, soft, float, deep, offset, block',
  );
  await assertRejects(() => run('--borders', 'heavy'), Error, 'thin, medium, thick');
  await assertRejects(() => run('--lines', 'bold'), Error, 'quiet, clear, ink');

  // --reset restores theme-preset.json density and tokens.css byte-for-byte.
  await run('--reset');
  assertEquals(await fs.readFile('/app/assets/theme-preset.json'), initialPreset);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), baseCss);
});

Deno.test('ui:theme accepts each form flag, rejects empty values and keeps the app unchanged on error', async () => {
  const fs = new MemoryFileSystemAdapter();
  const tokenEngine = new FreshUiTokenEngine();
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/tokens.css', await loadPresetCss('studio-utility'));
  const preset = '/app/assets/theme-preset.json';
  await fs.writeFile(preset, JSON.stringify({ id: 'studio-utility', density: 'comfortable' }));
  const run = async (...args: string[]) => {
    const lines: string[] = [];
    await createUiThemeCommand({
      installDependencies: { fs, tokenEngine },
      resolveUiAppRoot: () => Promise.resolve('/app'),
      print: (line) => lines.push(line),
    }).throwErrors().parse([...args, '--json']);
    return JSON.parse(lines.join(''));
  };
  const forms = Object.fromEntries(FORM_NAMES.map((name) => [name, COMPONENT_FORMS[name][0]]));
  const flags = Object.entries(forms).flatMap(([name, value]) => ['--' + name, value]);
  assertEquals((await run(...flags)).settings, forms);
  const before = await fs.readFile('/app/assets/styles.css');
  for (const flag of ['--buttons', '--meters', '--focus']) {
    await assertRejects(() => run(flag, ''), Error, 'Invalid ' + flag);
    await assertRejects(() => run(flag + '='), Error, 'Invalid ' + flag);
  }
  await assertRejects(() => run('--buttons', 'lip', '--meters', 'nope'), Error, 'Invalid --meters');
  assertEquals(await fs.readFile('/app/assets/styles.css'), before);
  assertEquals(JSON.parse(await fs.readFile(preset)).forms, forms);
});

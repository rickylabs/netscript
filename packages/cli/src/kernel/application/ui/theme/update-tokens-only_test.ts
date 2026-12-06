import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertRejects,
  assertStringIncludes,
} from '@std/assert';
import { join } from '@std/path';
import releasedThemeTokens from '../../../../../tests/fixtures/released-output/theme-tokens.json' with {
  type: 'json',
};
import { DenoFileSystem } from '../../../adapters/runtime/file-system/deno-file-system.ts';
import { MemoryFileSystemAdapter } from '../../../adapters/scaffold/memory-fs.ts';
import { FreshUiTokenEngine } from '../../../adapters/tokens/fresh-ui-token-engine.ts';
import { PathContainmentError } from '../../../domain/errors/path-containment-error.ts';
import { createUiUpdateCommand } from '../../../../public/features/ui/update/update-ui-command.ts';
import { applyBrandTheme } from './apply-brand-theme.ts';
import {
  MANAGED_TOKENS_END_MARKER,
  MANAGED_TOKENS_START_MARKER,
  mergeManagedTokensCss,
  updateUiTokensOnly,
} from './update-tokens-only.ts';

const V008_THEME_SEED = releasedThemeTokens.releases['v0.0.8']['theme-seed'];

Deno.test('ui:update theme-seed --tokens-only upgrades frozen v0.0.8 tokens while preserving local edits and reporting changes', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/styles.css', V008_THEME_SEED['assets/styles.css']);
  await fs.writeFile('/app/components/ui/button.tsx', '// app-customized button\n');

  // Seed with the frozen v0.0.8 tokens.css plus both an inline app custom variable
  // and trailing app-owned override blocks.
  const localOverrides = [
    '/* App local overrides */',
    ':root {',
    '  --ns-radius-md: 10px;',
    '  --app-brand-accent: #0f766e;',
    '}',
    '',
    "[data-theme='dark'] {",
    '  --ns-card: #1a1a1a;',
    '}',
    '',
    '.app-hero {',
    '  padding: var(--ns-space-4);',
    '}',
  ].join('\n');

  const v008WithLocalEdits = V008_THEME_SEED['assets/tokens.css'].replace(
    '--ns-z-toast: 50;\n}',
    '--ns-z-toast: 50;\n  --app-sidebar-width: 280px;\n}',
  ) + `\n${localOverrides}\n`;
  await fs.writeFile('/app/assets/tokens.css', v008WithLocalEdits);

  // Dry-run previews changes without mutating any file
  const preview = await updateUiTokensOnly(
    { root: '/app', name: 'theme-seed', dryRun: true },
    { fs },
  );
  assertEquals(preview.dryRun, true);
  assertEquals(preview.changed, true);
  assertEquals(preview.wrappedLegacyFile, true);
  assertEquals(preview.preservedCustomCss, true);
  assert(preview.addedTokens.length > 0, 'Expected v2 tokens added over v0.0.8');
  assertEquals(await fs.readFile('/app/assets/tokens.css'), v008WithLocalEdits);

  // Real run updates only the managed block
  const result = await updateUiTokensOnly({ root: '/app', name: 'theme-seed' }, { fs });
  assertEquals(result.dryRun, false);
  assertEquals(result.changed, true);
  assertEquals(result.theme, 'theme-seed');
  assertEquals(result.target, 'assets/tokens.css');
  assertEquals(result.preservedCustomCss, true);
  assert(result.addedTokens.length > 0);

  const upgraded = await fs.readFile('/app/assets/tokens.css');
  const startIdx = upgraded.indexOf(MANAGED_TOKENS_START_MARKER);
  const endIdx = upgraded.indexOf(MANAGED_TOKENS_END_MARKER);
  assert(startIdx >= 0 && endIdx > startIdx, 'Managed markers must wrap upstream tokens');

  const outsideAfter = upgraded.slice(endIdx + MANAGED_TOKENS_END_MARKER.length);
  assertStringIncludes(outsideAfter, '/* App local overrides */');
  assertStringIncludes(outsideAfter, '--ns-radius-md: 10px;');
  assertStringIncludes(outsideAfter, '--app-brand-accent: #0f766e;');
  assertStringIncludes(outsideAfter, '--ns-card: #1a1a1a;');
  assertStringIncludes(outsideAfter, '.app-hero {');
  assertStringIncludes(outsideAfter, '--app-sidebar-width: 280px;');

  // Unrelated files and absent lock file stay untouched
  assertEquals(await fs.readFile('/app/assets/styles.css'), V008_THEME_SEED['assets/styles.css']);
  assertEquals(await fs.readFile('/app/components/ui/button.tsx'), '// app-customized button\n');
  assertEquals(await fs.exists('/app/fresh-ui.lock.json'), false);

  // Re-running is idempotent
  const second = await updateUiTokensOnly({ root: '/app', name: 'theme-seed' }, { fs });
  assertEquals(second.changed, false);
  assertEquals(second.addedTokens, []);
  assertEquals(second.updatedTokens, []);
  assertEquals(second.removedTokens, []);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), upgraded);
});

Deno.test('ui:update --tokens-only preserves ui:theme brand block and pre/post custom CSS byte-for-byte', async () => {
  const fs = new MemoryFileSystemAdapter();
  const tokenEngine = new FreshUiTokenEngine();
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/tokens.css', V008_THEME_SEED['assets/tokens.css']);

  // Upgrade v0.0.8 -> theme-seed, then apply brand theme, then switch managed block to theme-studio-utility
  await updateUiTokensOnly({ root: '/app', name: 'theme-seed' }, { fs });
  await applyBrandTheme(
    { root: '/app', primary: '#2563eb', radius: 'sharp' },
    { fs, tokenEngine },
  );
  const withBrand = await fs.readFile('/app/assets/tokens.css');
  const brandIdx = withBrand.indexOf('/* netscript:brand-theme:start */');
  const endMarkerIdx = withBrand.indexOf(MANAGED_TOKENS_END_MARKER);
  assert(brandIdx > endMarkerIdx, 'Brand block must remain outside the managed token block');
  const originalBrandSlice = withBrand.slice(brandIdx);

  const switched = await updateUiTokensOnly(
    { root: '/app', name: 'theme-studio-utility' },
    { fs },
  );
  assertEquals(switched.changed, true);
  assertEquals(switched.preservedCustomCss, true);
  assert(switched.updatedTokens.length > 0 || switched.addedTokens.length > 0);
  const afterSwitch = await fs.readFile('/app/assets/tokens.css');
  assertStringIncludes(afterSwitch, originalBrandSlice);
  assertStringIncludes(afterSwitch, "[data-theme='studio'][data-flavor='utility']");

  // CLI command reports changes cleanly and rejects non-theme items
  const lines: string[] = [];
  const cmd = createUiUpdateCommand({
    installDependencies: { fs, tokenEngine },
    resolveUiAppRoot: () => Promise.resolve('/app'),
    print: (line) => lines.push(line),
  });
  await cmd.parse(['theme-studio-utility', '--tokens-only']);
  assertStringIncludes(lines.join('\n'), 'already up to date');

  await assertRejects(
    () => cmd.parse(['button', '--tokens-only']),
    Error,
    'registry:theme',
  );
});

Deno.test('mergeManagedTokensCss fails closed on malformed managed markers', () => {
  const broken = `${MANAGED_TOKENS_START_MARKER}\n:root { --ns-bg: #fff; }\n`;
  let caught: unknown;
  try {
    mergeManagedTokensCss(broken, ':root { --ns-bg: #fff; }\n');
  } catch (error) {
    caught = error;
  }
  assertInstanceOf(caught, Error);
  assertStringIncludes(caught.message, 'Malformed managed token markers');
});

Deno.test('#2869: ui:update --tokens-only rejects symlinked assets/tokens.css before any outside read or write', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-ui-update-tokens-link-' });
  const root = join(dir, 'app');
  const outside = join(dir, 'outside');
  try {
    await Deno.mkdir(join(root, 'routes'), { recursive: true });
    await Deno.mkdir(join(root, 'assets'), { recursive: true });
    await Deno.mkdir(outside, { recursive: true });
    await Deno.writeTextFile(join(root, 'deno.json'), '{}');

    const secretCss = join(outside, 'secret.css');
    await Deno.writeTextFile(secretCss, V008_THEME_SEED['assets/tokens.css']);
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
      updateUiTokensOnly({ root, name: 'theme-seed' }, { fs })
    );
    assertInstanceOf(err, PathContainmentError);
    assertEquals(err.violation, 'link-escape');
    assertEquals(reads.filter((p) => p.includes('tokens.css') || p.includes('secret.css')), []);
    assertEquals(writes, []);
    assertEquals(await Deno.readTextFile(secretCss), V008_THEME_SEED['assets/tokens.css']);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

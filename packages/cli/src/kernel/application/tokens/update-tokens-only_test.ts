import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertRejects,
  assertStringIncludes,
} from '@std/assert';
import { join } from '@std/path';
import releasedThemeTokens from '../../../../tests/fixtures/released-output/theme-tokens.json' with {
  type: 'json',
};
import { DenoFileSystem } from '../../adapters/runtime/file-system/deno-file-system.ts';
import { MemoryFileSystemAdapter } from '../../adapters/scaffold/memory-fs.ts';
import { FreshUiTokenEngine } from '../../adapters/tokens/fresh-ui-token-engine.ts';
import { PathContainmentError } from '../../domain/errors/path-containment-error.ts';
import { createUiUpdateCommand } from '../../../public/features/ui/update/update-ui-command.ts';
import { applyBrandTheme } from './apply-brand-theme.ts';
import { updateUiTokensOnly } from './update-tokens-only.ts';

const V008_THEME_SEED = releasedThemeTokens.releases['v0.0.8']['theme-seed'];
const MANAGED_START = '/* netscript:managed-tokens:start */';
const MANAGED_END = '/* netscript:managed-tokens:end */';

Deno.test('ui:update theme-seed --tokens-only preserves v0.0.8 in-place --ns-* edits, user-added tokens, and truthful summary', async () => {
  const fs = new MemoryFileSystemAdapter();
  const tokenEngine = new FreshUiTokenEngine();
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/styles.css', V008_THEME_SEED['assets/styles.css']);
  await fs.writeFile('/app/components/ui/button.tsx', '// app-customized button\n');

  // Exact F1 repro: rebrand --ns-primary inside :root and add --ns-indigo-5 inside :root.
  const v008WithInPlaceEdits = V008_THEME_SEED['assets/tokens.css']
    .replace('--ns-primary: var(--ns-copper-6);', '--ns-primary: #2563eb;')
    .replace('--ns-z-toast: 50;\n}', '--ns-z-toast: 50;\n  --ns-indigo-5: #6366f1;\n}');
  await fs.writeFile('/app/assets/tokens.css', v008WithInPlaceEdits);

  // Dry-run previews without writing
  const preview = await updateUiTokensOnly(
    { root: '/app', name: 'theme-seed', dryRun: true },
    { fs, tokenEngine },
  );
  assertEquals(preview.dryRun, true);
  assertEquals(preview.changed, true);
  assertEquals(preview.keptTokens, ['--ns-indigo-5', '--ns-primary']);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), v008WithInPlaceEdits);

  // CLI command prints truthful kept/updated/removed report
  const lines: string[] = [];
  const cmd = createUiUpdateCommand({
    installDependencies: { fs, tokenEngine },
    resolveUiAppRoot: () => Promise.resolve('/app'),
    print: (line) => lines.push(line),
  });
  await cmd.parse(['theme-seed', '--tokens-only']);
  const output = lines.join('\n');
  assertStringIncludes(output, '2 kept');
  assertStringIncludes(output, 'kept local overrides: --ns-indigo-5, --ns-primary');
  assertStringIncludes(output, '`cannot verify` by `netscript tokens check`');
  assertStringIncludes(output, 'netscript ui:theme --primary <color>');
  assertStringIncludes(output, 'tokens/semantic.tokens.json');

  const upgraded = await fs.readFile('/app/assets/tokens.css');
  const startIdx = upgraded.indexOf(MANAGED_START);
  const endIdx = upgraded.indexOf(MANAGED_END);
  assert(startIdx >= 0 && endIdx > startIdx);
  const outsideAfter = upgraded.slice(endIdx + MANAGED_END.length);
  assertStringIncludes(outsideAfter, '--ns-primary: #2563eb;');
  assertStringIncludes(outsideAfter, '--ns-indigo-5: #6366f1;');
  assertEquals(await fs.readFile('/app/assets/styles.css'), V008_THEME_SEED['assets/styles.css']);
  assertEquals(await fs.readFile('/app/components/ui/button.tsx'), '// app-customized button\n');
  assertEquals(await fs.exists('/app/fresh-ui.lock.json'), false);

  // Re-running is idempotent
  const second = await updateUiTokensOnly({ root: '/app', name: 'theme-seed' }, {
    fs,
    tokenEngine,
  });
  assertEquals(second.changed, false);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), upgraded);
});

Deno.test('ui:update --tokens-only is a no-op on identical pre-marker v2 preset and preserves ui:theme brand block on theme switch', async () => {
  const fs = new MemoryFileSystemAdapter();
  const tokenEngine = new FreshUiTokenEngine();
  const studioCss = await Deno.readTextFile(
    new URL('../../../../../fresh-ui/registry/theme/presets/studio-utility.css', import.meta.url),
  );
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/tokens.css', studioCss);

  // F2: re-syncing identical pre-marker studio-utility is a byte-identical no-op
  const noop = await updateUiTokensOnly(
    { root: '/app', name: 'theme-studio-utility' },
    { fs, tokenEngine },
  );
  assertEquals(noop.changed, false);
  assertEquals(noop.updatedTokens, []);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), studioCss);

  // Applying ui:theme then switching to theme-ns-one keeps brand block outside managed markers
  await applyBrandTheme(
    { root: '/app', primary: '#2563eb', radius: 'sharp' },
    { fs, tokenEngine },
  );
  const withBrand = await fs.readFile('/app/assets/tokens.css');
  const brandSlice = withBrand.slice(withBrand.indexOf('/* netscript:brand-theme:start */'));
  const switched = await updateUiTokensOnly(
    { root: '/app', name: 'theme-ns-one' },
    { fs, tokenEngine },
  );
  assertEquals(switched.changed, true);
  const afterSwitch = await fs.readFile('/app/assets/tokens.css');
  assertStringIncludes(afterSwitch, brandSlice);

  // Non-theme items are rejected
  const cmd = createUiUpdateCommand({
    installDependencies: { fs, tokenEngine },
    resolveUiAppRoot: () => Promise.resolve('/app'),
    print: () => {},
  });
  await assertRejects(() => cmd.parse(['button', '--tokens-only']), Error, 'registry:theme');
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
      updateUiTokensOnly({ root, name: 'theme-seed' }, {
        fs,
        tokenEngine: new FreshUiTokenEngine(),
      })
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

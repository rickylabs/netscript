import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertRejects,
  assertStringIncludes,
} from '@std/assert';
import { join } from '@std/path';
import { DenoFileSystem } from '../../../adapters/runtime/file-system/deno-file-system.ts';
import { MemoryFileSystemAdapter } from '../../../adapters/scaffold/memory-fs.ts';
import { FreshUiTokenEngine } from '../../../adapters/tokens/fresh-ui-token-engine.ts';
import { PathContainmentError } from '../../../domain/errors/path-containment-error.ts';
import { createUiThemeCommand } from '../../../../public/features/ui/theme/theme-ui-command.ts';
import { checkAppTokens } from '../../tokens/check-app-tokens.ts';
import { applyBrandTheme } from './apply-brand-theme.ts';

async function loadStudioCss(): Promise<string> {
  return await Deno.readTextFile(
    new URL(
      '../../../../../../fresh-ui/registry/theme/presets/studio-utility.css',
      import.meta.url,
    ),
  );
}

Deno.test('ui:theme rewrites only brand knobs, validates contrast, and preserves all non-brand tokens', async () => {
  const fs = new MemoryFileSystemAdapter();
  const baseCss = await loadStudioCss();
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

  // Verify the updated stylesheet passes `tokens check`
  const check = await checkAppTokens({ root: '/app' }, { fs, tokenEngine });
  assertEquals(check.pass, true);
  assertEquals(check.report.failures, []);

  // Re-running with identical options is idempotent
  const second = await applyBrandTheme(
    { root: '/app', primary: '#2563eb', radius: 'soft', font: 'Plus Jakarta Sans' },
    { fs, tokenEngine },
  );
  assertEquals(second.changed, false);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), updated);
});

Deno.test('ui:theme --dry-run validates and previews without writing, and unsafe colors fail without writes', async () => {
  const fs = new MemoryFileSystemAdapter();
  const baseCss = await loadStudioCss();
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile('/app/assets/tokens.css', baseCss);
  const tokenEngine = new FreshUiTokenEngine();

  const preview = await applyBrandTheme(
    { root: '/app', primary: '#0f766e', radius: 'sharp', dryRun: true },
    { fs, tokenEngine },
  );
  assertEquals(preview.dryRun, true);
  assertEquals(preview.changed, true);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), baseCss);

  for (const unsafe of ['#ffff00', '#f8fafc', '#111111', 'transparent']) {
    await assertRejects(
      () => applyBrandTheme({ root: '/app', primary: unsafe }, { fs, tokenEngine }),
      Error,
    );
    assertEquals(await fs.readFile('/app/assets/tokens.css'), baseCss);
  }

  // CLI command exercises --dry-run, --json, and invalid --radius refusal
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
  assertEquals(payload.contrast.failures, []);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), baseCss);

  await assertRejects(
    () => cmd.parse(['--radius', 'round']),
    Error,
    'sharp, default, soft',
  );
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
    const baseCss = await loadStudioCss();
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

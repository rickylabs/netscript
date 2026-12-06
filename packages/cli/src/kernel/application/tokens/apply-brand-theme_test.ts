import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertRejects,
  assertStringIncludes,
} from '@std/assert';
import { join } from '@std/path';
import { DenoFileSystem } from '../../adapters/runtime/file-system/deno-file-system.ts';
import { MemoryFileSystemAdapter } from '../../adapters/scaffold/memory-fs.ts';
import { FreshUiTokenEngine } from '../../adapters/tokens/fresh-ui-token-engine.ts';
import { PathContainmentError } from '../../domain/errors/path-containment-error.ts';
import { createUiThemeCommand } from '../../../public/features/ui/apply/theme-ui-command.ts';
import { applyBrandTheme } from './apply-brand-theme.ts';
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

  // F5 refusal: a newly failing dependent pair refuses with zero writes
  const coupled =
    `${terminalCss}\n[data-theme='terminal'][data-scheme='dark'] {\n  --ns-terminal-key-bg: #3b4252;\n  --ns-terminal-key-fg: var(--ns-primary);\n}\n`;
  await fs.writeFile('/app/assets/tokens.css', coupled);
  await assertRejects(
    () => applyBrandTheme({ root: '/app', primary: '#2563eb' }, { fs, tokenEngine }),
    Error,
    'terminal-key-fg',
  );
  assertEquals(await fs.readFile('/app/assets/tokens.css'), coupled);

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

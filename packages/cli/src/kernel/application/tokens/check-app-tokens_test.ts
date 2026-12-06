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
import { createTokensCommand } from '../../../public/features/tokens/tokens-group.ts';
import { checkAppTokens } from './check-app-tokens.ts';

async function loadShippedPresetCss(preset: string): Promise<string> {
  const path = new URL(
    `../../../../../fresh-ui/registry/theme/presets/${preset}.css`,
    import.meta.url,
  );
  return await Deno.readTextFile(path);
}

Deno.test('tokens check passes on shipped Studio Utility and NS One stylesheets', async () => {
  const tokenEngine = new FreshUiTokenEngine();
  for (const preset of ['studio-utility', 'ns-one']) {
    const fs = new MemoryFileSystemAdapter();
    await fs.writeFile('/app/deno.json', '{}');
    await fs.createDir('/app/routes');
    await fs.writeFile('/app/assets/tokens.css', await loadShippedPresetCss(preset));
    const result = await checkAppTokens({ root: '/app' }, { fs, tokenEngine });
    assertEquals(result.pass, true, `${preset} should pass contrast check`);
    assertEquals(result.report.failures, []);
    assert(result.report.checks > 10, `${preset} should check foreground and ring pairs`);
  }
});

Deno.test('tokens check fails on low-contrast *-fg and low-contrast focus ring', async () => {
  const tokenEngine = new FreshUiTokenEngine();
  const baseCss = await loadShippedPresetCss('studio-utility');

  // 1. Low-contrast *-fg override targeting the active Studio Utility light selector
  const badFgFs = new MemoryFileSystemAdapter();
  await badFgFs.writeFile('/app/deno.json', '{}');
  await badFgFs.createDir('/app/routes');
  await badFgFs.writeFile(
    '/app/assets/tokens.css',
    `${baseCss}\n:root, [data-theme='studio'][data-flavor='utility']:not([data-scheme='dark']) {\n  --ns-primary: #e5e7eb;\n  --ns-primary-fg: #ffffff;\n}\n`,
  );
  const badFg = await checkAppTokens({ root: '/app' }, { fs: badFgFs, tokenEngine });
  assertEquals(badFg.pass, false);
  assert(
    badFg.report.failures.some((failure) =>
      failure.scheme === 'light' && failure.pair === 'primary-fg/primary'
    ),
    'Expected primary-fg/primary failure',
  );

  // 2. Low-contrast focus ring override targeting the active Studio Utility light selector
  const badRingFs = new MemoryFileSystemAdapter();
  await badRingFs.writeFile('/app/deno.json', '{}');
  await badRingFs.createDir('/app/routes');
  await badRingFs.writeFile(
    '/app/assets/tokens.css',
    `${baseCss}\n:root, [data-theme='studio'][data-flavor='utility']:not([data-scheme='dark']) {\n  --ns-ring: #f2f2f2;\n}\n`,
  );
  const badRing = await checkAppTokens({ root: '/app' }, { fs: badRingFs, tokenEngine });
  assertEquals(badRing.pass, false);
  assert(
    badRing.report.failures.some((failure) =>
      failure.scheme === 'light' && failure.foregroundRole === 'ring'
    ),
    'Expected light ring contrast failure',
  );

  // 3. CLI command throws formatted diagnostic on failure and passes on valid CSS
  const messages: string[] = [];
  const cmd = createTokensCommand({
    fs: badRingFs,
    tokenEngine,
    resolveUiAppRoot: () => Promise.resolve('/app'),
    print: (line) => messages.push(line),
  });
  const err = await assertRejects(() => cmd.parse(['check']), Error, 'Token contrast check failed');
  assertStringIncludes(err.message, 'ring/');

  // Valid CSS with --json prints machine-readable report including advisory flag
  const okFs = new MemoryFileSystemAdapter();
  await okFs.writeFile('/app/deno.json', '{}');
  await okFs.createDir('/app/routes');
  await okFs.writeFile('/app/assets/tokens.css', baseCss);
  const jsonLines: string[] = [];
  const okCmd = createTokensCommand({
    fs: okFs,
    tokenEngine,
    resolveUiAppRoot: () => Promise.resolve('/app'),
    print: (line) => jsonLines.push(line),
  });
  await okCmd.parse(['check', '--json']);
  const parsed = JSON.parse(jsonLines.join('\n'));
  assertEquals(parsed.pass, true);
  assertEquals(parsed.advisory, true);
  assertEquals(parsed.report.failures, []);

  // Plain text pass output states advisory best-effort static check
  const textLines: string[] = [];
  const textCmd = createTokensCommand({
    fs: okFs,
    tokenEngine,
    resolveUiAppRoot: () => Promise.resolve('/app'),
    print: (line) => textLines.push(line),
  });
  await textCmd.parse(['check']);
  assertStringIncludes(textLines.join('\n'), 'advisory best-effort static check');
  assertStringIncludes(textLines.join('\n'), 'does not guarantee rendered contrast');

  // Cannot-verify-only failure headline distinguishes unverified items from below-AA ratios
  const unverifiedFs = new MemoryFileSystemAdapter();
  await unverifiedFs.writeFile('/app/deno.json', '{}');
  await unverifiedFs.createDir('/app/routes');
  await unverifiedFs.writeFile(
    '/app/assets/tokens.css',
    `${baseCss}\nbody { --ns-primary-fg: #3a3a3a; }\n`,
  );
  const unverifiedCmd = createTokensCommand({
    fs: unverifiedFs,
    tokenEngine,
    resolveUiAppRoot: () => Promise.resolve('/app'),
    print: () => {},
  });
  const unverifiedErr = await assertRejects(
    () => unverifiedCmd.parse(['check']),
    Error,
    'could not be verified',
  );
  assertEquals(unverifiedErr.message.includes('fell below WCAG AA'), false);
});

Deno.test('#2869: tokens check rejects symlinked assets/tokens.css before any outside read', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-tokens-check-link-' });
  const root = join(dir, 'app');
  const outside = join(dir, 'outside');
  try {
    await Deno.mkdir(join(root, 'routes'), { recursive: true });
    await Deno.mkdir(join(root, 'assets'), { recursive: true });
    await Deno.mkdir(outside, { recursive: true });
    await Deno.writeTextFile(join(root, 'deno.json'), '{}');
    const secret = join(outside, 'secret.css');
    await Deno.writeTextFile(secret, ':root { --ns-bg: #ffffff; }\n');
    await Deno.symlink(secret, join(root, 'assets', 'tokens.css'));

    const reads: string[] = [];
    const fs = new DenoFileSystem();
    const readFile = fs.readFile.bind(fs);
    fs.readFile = (path) => {
      reads.push(path);
      return readFile(path);
    };
    const err = await assertRejects(() =>
      checkAppTokens({ root }, { fs, tokenEngine: new FreshUiTokenEngine() })
    );
    assertInstanceOf(err, PathContainmentError);
    assertEquals(err.violation, 'link-escape');
    assertEquals(reads.filter((p) => p.includes('tokens.css') || p.includes('secret.css')), []);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('tokens check uses authoritative app preset config, ignores decoy app blocks, and fails on config disagreement', async () => {
  const tokenEngine = new FreshUiTokenEngine();
  const studioCss = await loadShippedPresetCss('studio-utility');
  const decoy = ":root,\n[data-theme='marketing'] {\n  --brand-hero: #ff5500;\n}\n";

  // 1. P2-B decoy appended to studio-utility passes clean with 114 Studio pairs checked.
  const decoyFs = new MemoryFileSystemAdapter();
  await decoyFs.writeFile('/app/deno.json', '{}');
  await decoyFs.createDir('/app/routes');
  await decoyFs.writeFile('/app/assets/tokens.css', `${studioCss}\n${decoy}`);
  await decoyFs.writeFile(
    '/app/tokens.config.json',
    JSON.stringify({ version: 1, preset: 'studio-utility' }),
  );
  const decoyResult = await checkAppTokens({ root: '/app' }, { fs: decoyFs, tokenEngine });
  assertEquals(decoyResult.pass, true);
  assertEquals(decoyResult.report.checks, 114);

  // 2. Same decoy with a failing Studio light override still catches the Studio failure.
  const failingDecoyFs = new MemoryFileSystemAdapter();
  await failingDecoyFs.writeFile('/app/deno.json', '{}');
  await failingDecoyFs.createDir('/app/routes');
  await failingDecoyFs.writeFile(
    '/app/assets/tokens.css',
    `${studioCss}\n[data-theme='studio'][data-flavor='utility']:not([data-scheme='dark']) { --ns-primary-fg: #3a3a3a; }\n${decoy}`,
  );
  const failingDecoy = await checkAppTokens({ root: '/app' }, { fs: failingDecoyFs, tokenEngine });
  assertEquals(failingDecoy.pass, false);
  assert(
    failingDecoy.report.failures.some((failure) =>
      failure.scheme === 'light' && failure.pair === 'primary-fg/primary'
    ),
  );

  // 3. Disagreement between tokens.config.json and assets/theme-preset.json fails closed.
  const disagreeFs = new MemoryFileSystemAdapter();
  await disagreeFs.writeFile('/app/deno.json', '{}');
  await disagreeFs.createDir('/app/routes');
  await disagreeFs.writeFile('/app/assets/tokens.css', studioCss);
  await disagreeFs.writeFile(
    '/app/tokens.config.json',
    JSON.stringify({ version: 1, preset: 'studio-utility' }),
  );
  await disagreeFs.writeFile(
    '/app/assets/theme-preset.json',
    JSON.stringify({ id: 'ns-one' }),
  );
  await assertRejects(
    () => checkAppTokens({ root: '/app' }, { fs: disagreeFs, tokenEngine }),
    Error,
    'Preset configuration mismatch',
  );
});

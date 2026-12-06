import { assertEquals, assertInstanceOf, assertRejects } from '@std/assert';
import { join } from '@std/path';

import { DenoFileSystem } from '../../adapters/runtime/file-system/deno-file-system.ts';
import { MemoryFileSystemAdapter } from '../../adapters/scaffold/memory-fs.ts';
import { PathContainmentError } from '../../domain/errors/path-containment-error.ts';
import {
  installUiRegistryItems,
  listUiRegistryItems,
  removeUiRegistryItem,
  updateUiRegistryItems,
} from './registry.ts';

const SDK_DENO_JSON = new URL('../../../../../sdk/deno.json', import.meta.url);

/** The `@netscript/sdk` release this workspace ships — the pin the manifest must carry. */
async function sdkWorkspaceVersion(): Promise<string> {
  const manifest = JSON.parse(await Deno.readTextFile(SDK_DENO_JSON)) as { version: string };
  return manifest.version;
}

async function readImports(
  fs: MemoryFileSystemAdapter,
): Promise<Record<string, string>> {
  const config = JSON.parse(await fs.readFile('/app/deno.json')) as {
    imports?: Record<string, string>;
  };
  return config.imports ?? {};
}

Deno.test('registry list mirrors the manifest and flags installed items', async () => {
  const fs = new MemoryFileSystemAdapter();
  const before = await listUiRegistryItems('/app', fs);
  const cn = before.items.find((item) => item.name === 'cn');
  if (!cn || cn.installed) throw new Error('Expected cn to start available');
  await fs.writeFile('/app/lib/cn.ts', '// installed');
  const after = await listUiRegistryItems('/app', fs);
  if (!after.items.find((item) => item.name === 'cn')?.installed) {
    throw new Error('Expected cn installed state');
  }
});

Deno.test('registry update reports local edits without clobbering them', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/app/lib/cn.ts', '// local edit');
  const result = await updateUiRegistryItems('/app', ['cn'], fs);
  if (!result.drifted.includes('/app/lib/cn.ts')) throw new Error('Expected edited file drift');
  if (await fs.readFile('/app/lib/cn.ts') !== '// local edit') {
    throw new Error('Update clobbered local edit');
  }
});

Deno.test('registry remove deletes files and dependency imports', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/app/lib/cn.ts', 'installed');
  await fs.writeFile(
    '/app/deno.json',
    JSON.stringify({ imports: { clsx: 'npm:clsx@^2.1.1', keep: 'npm:keep@1' } }),
  );
  await removeUiRegistryItem('/app', 'cn', fs);
  if (await fs.exists('/app/lib/cn.ts')) throw new Error('Removed file remains');
  const config = JSON.parse(await fs.readFile('/app/deno.json')) as {
    imports: Record<string, string>;
  };
  if (config.imports.clsx || !config.imports.keep) {
    throw new Error('Dependency pruning was not selective');
  }
});

Deno.test('installing the desktop items pins the SDK release the workspace ships', async () => {
  const fs = new MemoryFileSystemAdapter();
  await installUiRegistryItems(
    { projectRoot: '/app', names: ['desktop-only', 'desktop-update-prompt'], overwrite: false },
    { fs },
  );

  const imports = await readImports(fs);
  assertEquals(imports['@netscript/sdk'], `jsr:@netscript/sdk@${await sdkWorkspaceVersion()}`);
});

Deno.test('removing one desktop item keeps the SDK import the other still needs', async () => {
  const fs = new MemoryFileSystemAdapter();
  await installUiRegistryItems(
    { projectRoot: '/app', names: ['desktop-only', 'desktop-update-prompt'], overwrite: false },
    { fs },
  );
  await removeUiRegistryItem('/app', 'desktop-only', fs);

  const imports = await readImports(fs);
  assertEquals(imports['@netscript/sdk'], `jsr:@netscript/sdk@${await sdkWorkspaceVersion()}`);
});

Deno.test('legacy install resolves the declared button seam before alert-dialog', async () => {
  const fs = new MemoryFileSystemAdapter();
  const result = await installUiRegistryItems(
    { projectRoot: '/app', names: ['alert-dialog'], overwrite: false },
    { fs },
  );
  const order = result.installedItems;
  if (!order.includes('button') || order.indexOf('button') > order.indexOf('alert-dialog')) {
    throw new Error(`Expected button before alert-dialog: ${order.join(', ')}`);
  }
  if (!await fs.exists('/app/components/ui/button.tsx')) throw new Error('Seam copy missing');
});

Deno.test('lockless removal refuses a declared seam another installed item imports', async () => {
  const fs = new MemoryFileSystemAdapter();
  await installUiRegistryItems(
    { projectRoot: '/app', names: ['alert-dialog'], overwrite: false },
    { fs },
  );
  let refused = '';
  try {
    await removeUiRegistryItem('/app', 'button', fs);
  } catch (error) {
    refused = (error as Error).message;
  }
  assertEquals(refused, 'Registry item is still required by: alert-dialog');
  if (!await fs.exists('/app/components/ui/button.tsx')) throw new Error('Refusal deleted files');
  await removeUiRegistryItem('/app', 'alert-dialog', fs);
  await removeUiRegistryItem('/app', 'button', fs);
  if (await fs.exists('/app/components/ui/button.tsx')) throw new Error('Seam copy remains');
});

Deno.test('lockless removal refuses a seam that a partially copied dependent still imports', async () => {
  const fs = new MemoryFileSystemAdapter();
  await installUiRegistryItems(
    { projectRoot: '/app', names: ['alert-dialog'], overwrite: false },
    { fs },
  );
  // The dialog stylesheet is gone, but alert-dialog.tsx still imports ./button.tsx.
  await fs.remove('/app/assets/ui/alert-dialog.css');
  let refused = '';
  try {
    await removeUiRegistryItem('/app', 'button', fs);
  } catch (error) {
    refused = (error as Error).message;
  }
  assertEquals(refused, 'Registry item is still required by: alert-dialog');
  if (!await fs.exists('/app/components/ui/button.tsx')) throw new Error('Refusal deleted files');
});

Deno.test('lockless removal drops the removed item stylesheet import and keeps the rest', async () => {
  const fs = new MemoryFileSystemAdapter();
  await installUiRegistryItems(
    { projectRoot: '/app', names: ['alert-dialog'], overwrite: false },
    { fs },
  );
  const before = await fs.readFile('/app/assets/styles.css');
  if (!before.includes("@import './ui/alert-dialog.css';")) {
    throw new Error('Install import missing');
  }
  await removeUiRegistryItem('/app', 'alert-dialog', fs);
  const after = await fs.readFile('/app/assets/styles.css');
  if (after.includes("@import './ui/alert-dialog.css';")) {
    throw new Error('Removed item stylesheet import remains');
  }
  // The surviving aggregator is exactly what installing the remaining seam alone produces.
  const fresh = new MemoryFileSystemAdapter();
  await installUiRegistryItems({ projectRoot: '/app', names: ['button'], overwrite: false }, {
    fs: fresh,
  });
  assertEquals(after, await fresh.readFile('/app/assets/styles.css'));
});

/** A registry whose items each name one escaping target, plus a source that leaves the registry. */
const HOSTILE_REGISTRY = `export const freshUiRegistryManifest = {
  items: [
    { name: 'absolute', files: [{ source: 'item.ts', target: '/etc/x' }] },
    { name: 'parent', files: [{ source: 'item.ts', target: '../../x' }] },
    { name: 'nested', files: [{ source: 'item.ts', target: 'a/../../x' }] },
    { name: 'alias', files: [{ source: 'item.ts', target: '@ui/../../x' }] },
    {
      name: 'late',
      files: [
        { source: 'safe.ts', target: '@ui/safe.tsx' },
        { source: 'late.ts', target: '../late.ts' },
      ],
    },
    { name: 'source', files: [{ source: '../../outside.ts', target: '@ui/outside.tsx' }] },
  ],
  collections: [],
};
`;

// G-1 (RFC 0005 §9 INV-1): every escaping target is a structured error raised before any write.
Deno.test('G-1: registry install rejects escaping targets before writing anything', async () => {
  const registryRoot = await Deno.makeTempDir({ prefix: 'netscript-hostile-registry-' });
  try {
    await Deno.writeTextFile(join(registryRoot, 'registry.manifest.ts'), HOSTILE_REGISTRY);
    for (const name of ['absolute', 'parent', 'nested', 'alias', 'late', 'source']) {
      const fs = new MemoryFileSystemAdapter();
      for (const source of ['item.ts', 'safe.ts', 'late.ts']) {
        await fs.writeFile(join(registryRoot, source), 'export const value = 1;');
      }
      const seeded = [...fs.getFiles().keys()];
      const error = await assertRejects(() =>
        installUiRegistryItems(
          { projectRoot: '/app', registryRoot, names: [name], overwrite: true },
          { fs },
        )
      );
      assertEquals((error as Error).name, 'PathContainmentError', `${name}: ${error}`);
      assertEquals([...fs.getFiles().keys()], seeded, `${name} wrote before rejecting`);
    }
  } finally {
    await Deno.remove(registryRoot, { recursive: true });
  }
});

Deno.test('G-1: registry install refuses a target that escapes through a symlink', async () => {
  const fixture = await Deno.makeTempDir({ prefix: 'netscript-registry-link-' });
  const projectRoot = join(fixture, 'app');
  const outside = join(fixture, 'outside');
  try {
    await Deno.mkdir(projectRoot);
    await Deno.mkdir(outside);
    await Deno.symlink(outside, join(projectRoot, 'lib'));
    const error = await assertRejects(() =>
      installUiRegistryItems(
        { projectRoot, names: ['cn'], overwrite: true },
        { fs: new DenoFileSystem() },
      )
    );
    assertEquals((error as Error).name, 'PathContainmentError');
    assertEquals(await Array.fromAsync(Deno.readDir(outside)), []);
    assertEquals((await Array.fromAsync(Deno.readDir(projectRoot))).map((e) => e.name), ['lib']);
  } finally {
    await Deno.remove(fixture, { recursive: true });
  }
});

Deno.test('G-1: registry remove never deletes through a symlink escape', async () => {
  const fixture = await Deno.makeTempDir({ prefix: 'netscript-registry-link-' });
  const projectRoot = join(fixture, 'app');
  const outside = join(fixture, 'outside');
  try {
    await Deno.mkdir(projectRoot);
    await Deno.mkdir(outside);
    await Deno.writeTextFile(join(outside, 'cn.ts'), 'not a registry copy');
    await Deno.symlink(outside, join(projectRoot, 'lib'));
    const error = await assertRejects(() =>
      removeUiRegistryItem(projectRoot, 'cn', new DenoFileSystem())
    );
    assertEquals((error as Error).name, 'PathContainmentError');
    assertEquals(await Deno.readTextFile(join(outside, 'cn.ts')), 'not a registry copy');
  } finally {
    await Deno.remove(fixture, { recursive: true });
  }
});

// The stylesheet and deno.json are resolved with the copies, so a refusal deletes nothing.
for (const linked of ['assets/styles.css', 'deno.json']) {
  Deno.test(`G-1: registry remove refuses ${linked} linked out of the app before deleting`, async () => {
    const fixture = await Deno.makeTempDir({ prefix: 'netscript-registry-link-' });
    const projectRoot = join(fixture, 'app');
    const external = join(fixture, 'outside', 'external');
    try {
      await Deno.mkdir(join(projectRoot, 'assets'), { recursive: true });
      await Deno.mkdir(join(projectRoot, 'lib'));
      await Deno.mkdir(join(fixture, 'outside'));
      await Deno.writeTextFile(join(projectRoot, 'lib', 'cn.ts'), 'installed');
      await Deno.writeTextFile(external, '{}\n');
      await Deno.symlink(external, join(projectRoot, linked));
      const error = await assertRejects(() =>
        removeUiRegistryItem(projectRoot, 'cn', new DenoFileSystem())
      );
      assertInstanceOf(error, PathContainmentError);
      assertEquals(error.violation, 'link-escape');
      assertEquals(await Deno.readTextFile(join(projectRoot, 'lib', 'cn.ts')), 'installed');
      assertEquals(await Deno.readTextFile(external), '{}\n');
    } finally {
      await Deno.remove(fixture, { recursive: true });
    }
  });
}

// P1-1: the aggregator and deno.json are resolved with the component targets, before any write.
for (const linked of ['assets/styles.css', 'deno.json']) {
  Deno.test(`G-1: registry install refuses ${linked} linked out of the app before writing`, async () => {
    const fixture = await Deno.makeTempDir({ prefix: 'netscript-registry-link-' });
    const projectRoot = join(fixture, 'app');
    const external = join(fixture, 'outside', 'external');
    try {
      await Deno.mkdir(join(projectRoot, 'assets'), { recursive: true });
      await Deno.mkdir(join(fixture, 'outside'));
      // Valid JSON, so an unguarded install would parse and overwrite it instead of failing.
      await Deno.writeTextFile(external, '{}\n');
      await Deno.symlink(external, join(projectRoot, linked));
      const error = await assertRejects(() =>
        installUiRegistryItems(
          { projectRoot, names: ['cn'], overwrite: true },
          { fs: new DenoFileSystem() },
        )
      );
      assertInstanceOf(error, PathContainmentError);
      assertEquals(error.violation, 'link-escape');
      assertEquals(await Deno.readTextFile(external), '{}\n');
      // No component was copied ahead of the refusal either.
      assertEquals(
        (await Array.fromAsync(Deno.readDir(projectRoot))).map((e) => e.name).sort(),
        [
          ...new Set(['assets', linked.split('/')[0]]),
        ].sort(),
      );
    } finally {
      await Deno.remove(fixture, { recursive: true });
    }
  });
}

Deno.test('G-1: registry install never reads an unrequested theme source outside the registry', async () => {
  const fixture = await Deno.makeTempDir({ prefix: 'netscript-registry-theme-' });
  const registryRoot = join(fixture, 'registry');
  try {
    await Deno.mkdir(registryRoot);
    await Deno.writeTextFile(
      join(registryRoot, 'registry.manifest.ts'),
      `export const freshUiRegistryManifest = {
  items: [
    { name: 'theme', kind: 'theme', files: [{ source: '../p2-secret/leak.css', target: '@assets/styles.css' }] },
    { name: 'button', files: [{ source: 'button.tsx', target: '@ui/button.tsx' }] },
  ],
  collections: [],
};
`,
    );
    const fs = new MemoryFileSystemAdapter();
    await fs.writeFile(join(registryRoot, 'button.tsx'), 'export const Button = 1;');
    await fs.writeFile(join(fixture, 'p2-secret', 'leak.css'), 'secret');
    const seeded = [...fs.getFiles().keys()];
    const error = await assertRejects(() =>
      installUiRegistryItems(
        { projectRoot: '/app', registryRoot, names: ['button'], overwrite: true },
        { fs },
      )
    );
    assertInstanceOf(error, PathContainmentError);
    assertEquals(error.violation, 'escape');
    assertEquals(error.target, '../p2-secret/leak.css');
    assertEquals([...fs.getFiles().keys()], seeded);
  } finally {
    await Deno.remove(fixture, { recursive: true });
  }
});

import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import {
  FRONTEND_HANDSHAKE_CACHE_PATH,
  FrontendHandshakeCacheUnsafeError,
} from '../../../application/plugin/frontend-handshake.ts';
import { ContainedFrontendHandshakeCacheStore } from './frontend-handshake-cache-store.ts';

const store = new ContainedFrontendHandshakeCacheStore();

async function withDirectories(
  run: (root: string, outside: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-frontend-cache-' });
  const outside = await Deno.makeTempDir({ prefix: 'netscript-frontend-cache-outside-' });
  try {
    await run(root, outside);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(outside, { recursive: true });
  }
}

function entries(path: string): string[] {
  return [...Deno.readDirSync(path)].map((entry) => entry.name).sort();
}

Deno.test('cache store creates the cache directory and publishes by rename', async () => {
  await withDirectories(async (root) => {
    assertEquals(await store.read(root), { status: 'absent' });
    await store.write(root, '{"a":1}\n');
    await store.write(root, '{"a":2}\n');
    assertEquals(await store.read(root), { status: 'present', text: '{"a":2}\n' });
    assertEquals(entries(join(root, '.netscript', 'generated')), ['frontend.handshake.json']);
  });
});

Deno.test('cache store anchors at the physical root of a linked project path', async () => {
  await withDirectories(async (root, outside) => {
    const alias = join(outside, 'alias');
    await Deno.symlink(root, alias);
    await store.write(alias, 'x\n');
    assertEquals(await Deno.readTextFile(join(root, FRONTEND_HANDSHAKE_CACHE_PATH)), 'x\n');
  });
});

for (const linked of ['.netscript', '.netscript/generated'] as const) {
  Deno.test(`cache store refuses a linked ${linked} and writes nothing outside`, async () => {
    await withDirectories(async (root, outside) => {
      if (linked === '.netscript/generated') await Deno.mkdir(join(root, '.netscript'));
      await Deno.symlink(outside, join(root, linked));
      const error = await assertRejects(
        () => store.write(root, 'x\n'),
        FrontendHandshakeCacheUnsafeError,
      );
      assertStringIncludes(error.message, 'link');
      assertEquals(entries(outside), []);
      assertEquals((await store.read(root)).status, 'unsafe');
      await assertRejects(() => store.remove(root), FrontendHandshakeCacheUnsafeError);
    });
  });
}

Deno.test('cache store refuses a linked cache file and leaves its target untouched', async () => {
  await withDirectories(async (root, outside) => {
    await Deno.mkdir(join(root, '.netscript', 'generated'), { recursive: true });
    const target = join(outside, 'victim.json');
    await Deno.writeTextFile(target, 'precious');
    await Deno.symlink(target, join(root, FRONTEND_HANDSHAKE_CACHE_PATH));
    await assertRejects(() => store.write(root, 'x\n'), FrontendHandshakeCacheUnsafeError);
    await assertRejects(() => store.remove(root), FrontendHandshakeCacheUnsafeError);
    assertEquals((await store.read(root)).status, 'unsafe');
    assertEquals(await Deno.readTextFile(target), 'precious');
  });
});

Deno.test('cache store never removes or replaces a directory at the cache path', async () => {
  await withDirectories(async (root) => {
    const cache = join(root, FRONTEND_HANDSHAKE_CACHE_PATH);
    await Deno.mkdir(join(cache, 'keep'), { recursive: true });
    await Deno.writeTextFile(join(cache, 'keep', 'data.txt'), 'precious');
    await assertRejects(() => store.remove(root), FrontendHandshakeCacheUnsafeError);
    await assertRejects(() => store.write(root, 'x\n'), FrontendHandshakeCacheUnsafeError);
    assertEquals(await Deno.readTextFile(join(cache, 'keep', 'data.txt')), 'precious');
    assertEquals(entries(join(root, '.netscript', 'generated')), ['frontend.handshake.json']);
  });
});

Deno.test('cache store removes only a regular cache file', async () => {
  await withDirectories(async (root) => {
    assertEquals(await store.remove(root), 'absent');
    await store.write(root, 'x\n');
    assertEquals(await store.remove(root), 'removed');
    assertEquals(await store.read(root), { status: 'absent' });
    assertEquals(entries(join(root, '.netscript', 'generated')), []);
  });
});

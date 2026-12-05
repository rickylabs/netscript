/**
 * The core namespace alias `@netscript/fresh-ui/<item>` and the bare core name address the same
 * installed item across add, update, `ui:add --diff` and remove.
 */
import { assert, assertEquals } from '@std/assert';
import { MemoryFileSystemAdapter } from '../../../../adapters/scaffold/memory-fs.ts';
import { readUiLock } from '../config-lock.ts';
import { installUiRegistry } from '../install-registry.ts';
import { removeUiRegistry, updateUiRegistry } from '../registry-lifecycle.ts';

const CARD_TSX = '/app/components/ui/card.tsx';
const ALIAS = '@netscript/fresh-ui/card';

async function installedApp(spelling: string) {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/app/deno.json', '{}');
  await installUiRegistry({ root: '/app', names: [spelling] }, { fs });
  return fs;
}

for (
  const [added, other] of [[ALIAS, 'card'], ['card', ALIAS]] as const
) {
  Deno.test(`an item added as ${added} is locked once as card and is requested`, async () => {
    const fs = await installedApp(added);
    const lock = await readUiLock('/app', fs);
    assert(lock);
    assert(Object.hasOwn(lock.items, 'card'));
    assertEquals(Object.hasOwn(lock.items, ALIAS), false);
    assertEquals(lock.items.card.requested, true);
    // Re-adding with the other spelling is the same item, not a second lock entry.
    await installUiRegistry({ root: '/app', names: [other] }, { fs });
    const again = await readUiLock('/app', fs);
    assertEquals(Object.keys(again!.items).sort(), Object.keys(lock.items).sort());
  });

  for (const spelling of [added, other]) {
    Deno.test(`an item added as ${added} updates, diffs and removes as ${spelling}`, async () => {
      const fs = await installedApp(added);
      const original = await fs.readFile(CARD_TSX);

      await fs.remove(CARD_TSX);
      const updated = await updateUiRegistry('/app', [spelling], { fs });
      assert(updated.updated.includes(CARD_TSX), `update ${spelling} must restore the copy`);
      assertEquals(await fs.readFile(CARD_TSX), original);

      const edited = `${original}// local edit\n`;
      await fs.writeFile(CARD_TSX, edited);
      const before = new Map(fs.getFiles());
      const diff = await installUiRegistry({ root: '/app', names: [spelling], diff: true }, { fs });
      assertEquals(fs.getFiles(), before, '--diff must not write');
      const local = diff.diffs.find((entry) => entry.path === 'components/ui/card.tsx');
      assert(local?.localEdited, `--diff ${spelling} must report the local edit`);
      await fs.writeFile(CARD_TSX, original);

      const removed = await removeUiRegistry('/app', spelling, { fs });
      assert(removed.includes(CARD_TSX), `remove ${spelling} must delete the copy`);
      assertEquals(await fs.exists(CARD_TSX), false);
      const lock = await readUiLock('/app', fs);
      assertEquals(Object.hasOwn(lock!.items, 'card'), false);
    });
  }
}

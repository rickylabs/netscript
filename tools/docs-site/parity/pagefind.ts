import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

export const shard: RegExp =
  /^pagefind\/(?:pagefind\.en_[a-f0-9]+\.pf_meta|(?:fragment|index|filter)\/en_[a-f0-9]+\.pf_(?:fragment|index|filter))$/;

/** Shards are content-addressed. Verify each index against its own metadata and compare URLs. */
export async function pagefindIndex(root: string, files: string[]): Promise<Map<string, string>> {
  const read = async (file: string) => gunzipSync(await Deno.readFile(join(root, file))).toString();
  const entry =
    JSON.parse(await Deno.readTextFile(join(root, 'pagefind/pagefind-entry.json'))).languages.en;
  const meta = await read('pagefind/pagefind.' + entry.hash + '.pf_meta');
  const references = new Set(meta.match(/en_[a-f0-9]{7}/g));
  const pages = new Map<string, string>();
  for (const file of files.filter((f) => shard.test(f) && !f.endsWith('.pf_meta'))) {
    const key = file.split('/').pop()!.split('.')[0];
    if (!references.delete(key)) throw new Error('Unreferenced Pagefind file ' + file);
    const data = await read(file);
    if (!data.startsWith('pagefind_dcd')) throw new Error('Invalid Pagefind file ' + file);
    if (file.endsWith('.pf_fragment')) {
      const { url, content } = JSON.parse(data.slice('pagefind_dcd'.length));
      pages.set(url, content);
    }
  }
  if (references.size || !pages.size || pages.size !== entry.page_count) {
    throw new Error('Missing Pagefind destinations or shards ' + [...references]);
  }
  return pages;
}

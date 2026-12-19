import { assertEquals } from '@std/assert';
import { chunk } from '@std/collections';
import { DenoGeneratedSourceFormatter } from '../../../../adapters/runtime/process/deno-generated-source-formatter.ts';
import { DenoProcess } from '../../../../adapters/runtime/process/deno-process.ts';
import { UiConfigSchema } from '../../../../domain/ui/ui-config.ts';
import { planUiCopies } from '../copy-files.ts';
import { createUiRegistryClient } from '../registry-client.ts';

/** Compiled token files, which an app never edits by hand. */
const COMPILED = /^static\/presets\//;

Deno.test('formatting an app does not change a copied file, so the copy does not count as edited', async () => {
  const config = UiConfigSchema.parse({});
  const client = await createUiRegistryClient(config, {});
  const copies = new Map<string, string>();
  for (const { name } of (await client.catalog()).items) {
    for (const copy of planUiCopies('/app', await client.resolve([name]), config)) {
      if (!copy.managed && !COMPILED.test(copy.target)) copies.set(copy.target, copy.content);
    }
  }
  const formatter = new DenoGeneratedSourceFormatter(new DenoProcess());
  const changed: string[] = [];
  for (const batch of chunk([...copies], 250)) {
    const formatted = await formatter.formatContents(
      batch.map(([targetPath, content]) => ({ targetPath, content })),
    );
    changed.push(...batch.filter(([, content], at) => content !== formatted[at]).map(([to]) => to));
  }
  assertEquals(changed, [], 'Format the source: deno fmt --line-width 100 --single-quote <file>');
});

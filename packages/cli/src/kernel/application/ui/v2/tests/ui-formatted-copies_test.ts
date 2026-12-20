import { assertEquals } from '@std/assert';
import { chunk } from '@std/collections';
import { DenoGeneratedSourceFormatter } from '../../../../adapters/runtime/process/deno-generated-source-formatter.ts';
import { DenoProcess } from '../../../../adapters/runtime/process/deno-process.ts';
import { UiConfigSchema } from '../../../../domain/ui/ui-config.ts';
import { planUiCopies, type UiCopyFile } from '../copy-files.ts';
import { createUiRegistryClient } from '../registry-client.ts';

/** Compiled token files, which an app never edits by hand. */
const COMPILED = /^static\/presets\//;

Deno.test('formatting an app does not change a copied file, so the copy does not count as edited', async () => {
  const config = UiConfigSchema.parse({});
  const client = await createUiRegistryClient(config, {});
  const copies = new Map<string, UiCopyFile>();
  for (const { name } of (await client.catalog()).items) {
    for (const copy of planUiCopies('/app', await client.resolve([name]), config)) {
      if (copy.managed || COMPILED.test(copy.target)) continue;
      // Different styles can supply the same target. Check each source once per destination.
      copies.set(JSON.stringify([copy.source, copy.target]), copy);
    }
  }
  const formatter = new DenoGeneratedSourceFormatter(new DenoProcess());
  const changed: string[] = [];
  for (const batch of chunk([...copies.values()], 250)) {
    const formatted = await formatter.formatContents(
      batch.map(({ target, content }) => ({ targetPath: target, content })),
    );
    batch.forEach(({ content, source }, at) => {
      if (content !== formatted[at]) changed.push(source);
    });
  }
  assertEquals(changed, [], 'Format the source: deno fmt --line-width 100 --single-quote <file>');
});

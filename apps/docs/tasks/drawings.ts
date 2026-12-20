import { join } from '@std/path';
import { drawingCss } from '../content/figures.ts';
import { gzipSize } from './page-weight.ts';

/** Independent entry points keep one drawing from fetching the other two. */
export async function buildDrawings(out: string): Promise<void> {
  const { rolldown } = await import('rolldown');
  const source = join(import.meta.dirname!, '../client/drawings');
  await Deno.mkdir(out, { recursive: true });
  await Deno.writeTextFile(
    join(out, 'sim.css'),
    await Deno.readTextFile(join(source, 'sim.css')) + drawingCss,
  );
  for (const id of ['jobs', 'workflow', 'stream', 'load']) {
    const bundle = await rolldown({ input: join(source, id + '.main.ts') });
    try {
      const { output } = await bundle.write({ file: join(out, id + '.js'), minify: true });
      const size = await gzipSize(new TextEncoder().encode(output[0].code));
      console.log(id + ' ' + size + ' bytes gzip');
      if (size > 10.7 * 1024) throw new Error(id + ' exceeds 10.7 KB gzip.');
    } finally {
      await bundle.close();
    }
  }
}

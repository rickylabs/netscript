import { netscriptContexts, netscriptFiles } from './netscript-theme.ts';

const directory = new URL('../registry/theme/presets/', import.meta.url);
const check = Deno.args.includes('--check');
try {
  const files = netscriptFiles(await netscriptContexts());
  const stale: string[] = [];
  for (const [name, content] of Object.entries(files)) {
    const destination = new URL(name, directory);
    if (!check) {
      await Deno.writeTextFile(destination, content);
      continue;
    }
    const actual = await Deno.readTextFile(destination).catch((error: unknown) => {
      if (error instanceof Deno.errors.NotFound) return undefined;
      throw error;
    });
    if (actual !== content) stale.push(name);
  }
  if (stale.length) {
    throw new Error(`Stale NetScript theme: ${stale.join(', ')}; run deno task tokens:build`);
  }
  console.log(
    `${check ? 'Checked' : 'Built'} the NetScript theme: ${Object.keys(files).join(', ')}`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  Deno.exitCode = 1;
}

import { fileURLToPath } from 'node:url';
import { writeFixtureConfig } from './fixture-config.ts';

/** Build real registry/runtime sources with the workspace's current dependency catalog. */
const generatedConfig = await writeFixtureConfig();
// Write the CSS of every theme, as the package builds it for an app.
const presets = await new Deno.Command(Deno.execPath(), {
  args: [
    'run',
    '--no-lock',
    '--config',
    fileURLToPath(new URL('../../deno.json', import.meta.url)),
    '--allow-read',
    '--allow-env',
    '--allow-write=test-results',
    'gap-preset-build.ts',
  ],
}).output();
if (!presets.success) {
  await Deno.stderr.write(presets.stderr);
  Deno.exit(presets.code);
}
// Render the copy-only Markdown template through a real temporary consumer first.
const prose = await new Deno.Command(Deno.execPath(), {
  args: [
    'run',
    '--no-lock',
    '--config',
    fileURLToPath(new URL('../../deno.json', import.meta.url)),
    '--allow-read',
    '--allow-write',
    '--allow-run',
    'gap-prose-build.ts',
  ],
}).output();
if (!prose.success) {
  await Deno.stderr.write(prose.stderr);
  Deno.exit(prose.code);
}
// Server-render the foundations page once so tests can observe it before islands hydrate.
const ssr = await new Deno.Command(Deno.execPath(), {
  args: [
    'run',
    '--no-lock',
    '--config',
    generatedConfig,
    '--allow-read',
    '--allow-write=test-results',
    'gap-ssr.tsx',
  ],
}).output();
if (!ssr.success) {
  await Deno.stderr.write(ssr.stderr);
  Deno.exit(ssr.code);
}
// Server-render the static shell, AI, docs and Desktop pages that hydrate selected islands.
const shell = await new Deno.Command(Deno.execPath(), {
  args: [
    'run',
    '--no-lock',
    '--config',
    generatedConfig,
    '--allow-read',
    '--allow-write=test-results',
    'gap-shell-ssr.tsx',
  ],
}).output();
if (!shell.success) {
  await Deno.stderr.write(shell.stderr);
  Deno.exit(shell.code);
}
const result = await new Deno.Command(Deno.execPath(), {
  args: [
    'bundle',
    '--no-lock',
    '--config',
    generatedConfig,
    '--platform',
    'browser',
    '--output',
    'test-results/gap-fixture.js',
    'gap-fixture.tsx',
  ],
}).output();
await Deno.stdout.write(result.stdout);
await Deno.stderr.write(result.stderr);
Deno.exit(result.code);

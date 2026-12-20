import { join } from '@std/path';
import { TOKEN_PRESETS } from '../../../packages/fresh-ui/src/tokens/domain/token-presets.ts';
import { createExampleProject } from '../content/code/example-project.ts';
import { REPO_ROOT } from './options.ts';
import { GENERATED_DIR } from './code-check.ts';

const widths = [1440, 390];
const schemes = ['light', 'dark'];
const base = `*,::before,::after{box-sizing:border-box;margin:0;padding:0;border:0 solid}
body{background:var(--ns-bg);color:var(--ns-fg);font-family:var(--ns-font-sans);padding:var(--ns-page-gutter,24px)}
a{text-decoration:none}button{font:inherit}`;

/** Include the actual markup and styles so unrelated presets do not invalidate a capture. */
export async function pictureKey(...inputs: string[]): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(inputs));
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex()
    .slice(0, 20);
}

export async function cached(files: string[]): Promise<boolean> {
  for (const file of files) {
    try {
      if (!(await Deno.stat(file)).size) return false;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return false;
      throw error;
    }
  }
  return true;
}

async function generate() {
  const { rolldown } = await import('rolldown');
  const project = await createExampleProject(REPO_ROOT, GENERATED_DIR);
  const assets = join(project.root, 'apps/my-app-web/assets');
  const read = (path: string) => Deno.readTextFile(join(assets, path));
  const styles = await read('styles.css');
  const sheets = Array.from(
    styles.matchAll(/@import '\.\/(ui\/[^']+|layouts.css)'/g),
    (m) => m[1],
  );
  const shared = [
    base,
    ...await Promise.all([...sheets, 'workspace.css'].map(read)),
  ].join('\n');
  const render = await new Deno.Command(Deno.execPath(), {
    cwd: project.root,
    args: [
      'eval',
      '--no-lock',
      `
import {h} from 'preact';
import {render} from 'preact-render-to-string';
import Members from '@app/routes/members/index.tsx';
console.log(render(h(Members,{})));`,
    ],
    stderr: 'inherit',
  }).output();
  if (!render.success) {
    throw new Error('Could not render the example members page.');
  }
  const body = new TextDecoder().decode(render.stdout);
  const out = join(import.meta.dirname!, '../static/theme-pictures');
  await Deno.mkdir(out, { recursive: true });
  const reader = await rolldown({
    input: join(import.meta.dirname!, '../client/theme-picture.ts'),
  });
  try {
    await reader.write({ file: join(out, 'picture.js'), minify: true });
  } finally {
    await reader.close();
  }
  const manifest: Record<string, Record<string, string>> = {};
  const jobs = [];
  const capture = join(REPO_ROOT, 'tools/fresh-ui-browser/capture-members.mjs');
  const driver = await Deno.readTextFile(capture);
  for (const { id, language, flavor } of TOKEN_PRESETS) {
    const css = await Deno.readTextFile(
      join(REPO_ROOT, 'packages/fresh-ui/registry/theme/presets', id + '.css'),
    );
    const html = `<!doctype html><html data-theme="${language}" data-flavor="${
      flavor ?? ''
    }"><meta name="viewport" content="width=device-width"><style>${css}\n${shared}</style><body>${body}</body></html>`;
    const key = await pictureKey(html, driver);
    const files: Record<string, string> = manifest[id] = {};
    const shots = [];
    for (const width of widths) {
      for (const scheme of schemes) {
        const variant = scheme + '-' + width;
        const file = files[variant] = `${id}-${key}-${variant}.jpg`;
        shots.push({ width, scheme, path: join(out, file) });
      }
    }
    if (!await cached(shots.map((s) => s.path))) jobs.push({ id, html, shots });
  }
  if (jobs.length) {
    const child = new Deno.Command('node', { args: [capture], stdin: 'piped' })
      .spawn();
    await new Blob([JSON.stringify(jobs)]).stream().pipeTo(child.stdin);
    if (!(await child.status).success) {
      throw new Error('Could not capture the members page.');
    }
  }
  await Deno.writeTextFile(
    join(out, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
  );
  // This directory is public. Retain only the variants named by the new manifest.
  const current = new Set(Object.values(manifest).flatMap((files) => Object.values(files)));
  for await (const { name } of Deno.readDir(out)) {
    if (/^[a-z0-9-]+-[a-f0-9]{20}-(dark|light)-(390|1440)\.jpg$/.test(name) && !current.has(name)) {
      await Deno.remove(join(out, name));
    }
  }
  console.log(`${jobs.length} of ${TOKEN_PRESETS.length} themes captured.`);
}
if (import.meta.main) await generate();

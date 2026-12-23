import { join } from 'node:path';

export const ORIGIN = 'https://rickylabs.github.io';
export const ROOT = '/netscript/';
export const NEXT = '/netscript/next/';
export const PROVENANCE = 'docs-provenance.json';
/** Fresh has the landing page here, and Lume an article. */
export const LANDING = '/';

export interface Provenance {
  commit: string;
  channel: string;
  mount: string;
  routeCount: number;
  routes: string[];
  filesSha256: string;
  files: Record<string, string>;
}

export async function filesUnder(root: string, prefix = ''): Promise<string[]> {
  const paths: string[] = [];
  for await (const entry of Deno.readDir(join(root, prefix))) {
    const path = prefix + entry.name;
    if (entry.isDirectory) paths.push(...await filesUnder(root, path + '/'));
    else if (entry.isFile) paths.push(path);
    else throw new Error('Unexpected output ' + path);
  }
  return paths.sort();
}

export async function digest(content: Uint8Array<ArrayBuffer>): Promise<string> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', content)).toHex();
}

export function route(file: string): string {
  return '/' + file.replace(/(^|\/)index\.html$/, '$1');
}

export async function provenance(
  root: string,
  commit: string,
  channel: string,
  mount: string,
): Promise<Provenance> {
  if (!/^[a-f\d]{40}$/.test(commit)) throw new Error('Expected a full commit SHA');
  const files: Record<string, string> = {};
  const routes: string[] = [];
  for (const path of await filesUnder(root)) {
    if (path === PROVENANCE) continue;
    files[path] = await digest(await Deno.readFile(join(root, path)));
    if (path.endsWith('.html')) routes.push(route(path));
  }
  const filesSha256 = await digest(new TextEncoder().encode(JSON.stringify(files)));
  return { commit, channel, mount, routeCount: routes.length, routes, filesSha256, files };
}

export async function gitCommit(root: string, ref = 'HEAD'): Promise<string> {
  const result = await new Deno.Command('git', {
    args: ['rev-parse', '--verify', ref + '^{commit}'],
    cwd: root,
  }).output();
  if (!result.success) throw new Error('Cannot resolve commit ' + ref);
  return new TextDecoder().decode(result.stdout).trim();
}

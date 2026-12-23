/** The files that the build writes for this page. A chapter loads them when it needs them. */
import { byId } from './motion.ts';

/** Read a file from `static/landing-files/`. */
export async function readFile<Content>(name: string): Promise<Content> {
  return await readJson(`${byId('main').dataset.base}landing-files/${name}`);
}

export async function readJson<Content>(address: string): Promise<Content> {
  const response = await fetch(address);
  if (!response.ok) throw new Error(`${address} did not load: ${response.status}.`);
  return await response.json();
}

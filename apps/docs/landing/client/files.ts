/** The files that the build writes for this page. A chapter loads them when it needs them. */
import { byId } from './motion.ts';

/** The address of a file in `static/landing-files/`. */
export function addressOf(name: string): string {
  return `${byId('main').dataset.base}landing-files/${name}`;
}

export async function readFile<Content>(name: string): Promise<Content> {
  return await readJson(addressOf(name));
}

export async function readText(name: string): Promise<string> {
  return await (await read(addressOf(name))).text();
}

export async function readJson<Content>(address: string): Promise<Content> {
  return await (await read(address)).json();
}

async function read(address: string): Promise<Response> {
  return await twice(async () => {
    const response = await fetch(address);
    if (!response.ok) throw new Error(`${address} did not load: ${response.status}.`);
    return response;
  });
}

/** Load it, and try once more when that fails. A server sometimes refuses a file for a moment. */
export async function twice<Result>(load: () => Promise<Result>): Promise<Result> {
  try {
    return await load();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return await load();
  }
}

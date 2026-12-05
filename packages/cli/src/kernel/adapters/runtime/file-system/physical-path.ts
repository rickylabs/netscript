import { basename, dirname, join, resolve } from '@std/path';

/**
 * Resolve where `path` physically lands: the real path of its nearest existing ancestor joined with
 * the segments that do not exist yet.
 *
 * An entry that exists but cannot be resolved is a dangling symbolic link. It is rejected, because
 * writing through it would create the link's target wherever that points.
 */
export async function resolvePhysicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  try {
    // lstat does not follow the final link, so it still sees a dangling link as an entry.
    await Deno.lstat(absolute);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    const parent = dirname(absolute);
    if (parent === absolute) return absolute;
    return join(await resolvePhysicalPath(parent), basename(absolute));
  }
  try {
    return await Deno.realPath(absolute);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      throw new Error(`${absolute} is a dangling symbolic link`);
    }
    throw error;
  }
}

/** Cache identity and post-commit dispatch. @module */
import type { CacheEviction, CacheKey, ReadCache } from './contract.ts';

const utf8 = new TextEncoder();

function field(value: string): string {
  if (typeof value !== 'string' || !value || value.length > 256 || !value.isWellFormed()) {
    throw new TypeError('Invalid cache key field');
  }
  const bytes = utf8.encode(value).length;
  if (bytes > 256) throw new RangeError('Cache key field exceeds 256 bytes');
  return bytes + ':' + value;
}

type Owner = (ids: readonly string[]) => Promise<CacheEviction>;

// Private slots survive neither a spread nor a forged prototype. Ownership travels
// with the key, so the module never has to retain a cache or a key registry.
class OwnedKey implements CacheKey {
  declare readonly __cacheKey: CacheKey['__cacheKey'];
  readonly #owner: Owner;
  readonly #id: string;

  constructor(owner: Owner, id: string) {
    this.#owner = owner;
    this.#id = id;
  }

  static unpack(key: CacheKey, expected?: Owner) {
    if (!(key instanceof OwnedKey) || !(#owner in key) || (expected && key.#owner !== expected)) {
      throw new TypeError('Invalid cache key owner');
    }
    return { owner: key.#owner, id: key.#id };
  }
}

/** Bind the namespace and owner once at construction. */
export function cacheKeys(
  namespace: string,
  owner: Owner,
): Pick<ReadCache<never>, 'key' | 'evict'> & { id(key: CacheKey): string } {
  const prefix = 'cache:v1:' + field(namespace);
  return {
    key(partition: string, ...parts: string[]): CacheKey {
      let id = prefix + field(partition);
      for (const part of parts) {
        id += field(part);
        if (id.length > 1024) throw new RangeError('Cache key exceeds 1024 bytes');
      }
      if (utf8.encode(id).length > 1024) throw new RangeError('Cache key exceeds 1024 bytes');
      return Object.freeze(new OwnedKey(owner, id));
    },
    id: (key: CacheKey) => OwnedKey.unpack(key, owner).id,
    evict: (keys: readonly CacheKey[]) => dispatch(keys, owner),
  };
}

async function dispatch(keys: readonly CacheKey[], expected?: Owner): Promise<CacheEviction> {
  if (!Array.isArray(keys) || keys.length > 16) {
    throw new RangeError('Expected up to 16 cache keys');
  }
  const groups = new Map<Owner, Set<string>>();
  const count = keys.length;
  for (let i = 0; i < count; i++) {
    const { owner, id } = OwnedKey.unpack(keys[i], expected);
    const group = groups.get(owner) ?? new Set<string>();
    group.add(id);
    groups.set(owner, group);
  }
  const results = await Promise.all(Array.from(groups, ([owner, ids]) => owner([...ids])));
  return results.includes('dropped')
    ? 'dropped'
    : results.includes('queued')
    ? 'queued'
    : 'evicted';
}

/**
 * Validate up to 16 keys before any I/O, then deduplicate and evict in parallel by owner.
 * Invoke only after confirmed commit or replay. Mapping and validation failures must be
 * reported separately by the caller and must not change the committed outcome.
 *
 * @example
 * ```ts
 * import { evictCacheKeys, type CacheKey } from '@netscript/kv/singleflight';
 * const affected: readonly CacheKey[] = [];
 * await evictCacheKeys(affected);
 * ```
 */
export function evictCacheKeys(keys: readonly CacheKey[]): Promise<CacheEviction> {
  return dispatch(keys);
}

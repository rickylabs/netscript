import { missingRegistryItem } from '../retired-charts.ts';
import { z } from 'zod';
import type {
  FRESH_UI_CORE_REGISTRY_NAMESPACE,
  Registry,
  RegistryFile,
  RegistryItem,
  RegistryPack,
  RegistryPackSource,
} from '@netscript/fresh-ui/registry-v2';
import type { UiConfig } from '../../../domain/ui/ui-config.ts';
import {
  isUiRelativePath,
  parseUiRegistryJson,
  uiRegistryUrl,
} from '../../../domain/ui/ui-config.ts';
import type { UiRegistryTransportPort } from '../../../ports/ui-registry-port.ts';
import type { UiRegistryPathPort } from '../../../ports/ui-registry-port.ts';
import type { FileSystemPort } from '../../../ports/file-system-port.ts';
import type { TokenEnginePort } from '../../../ports/token-engine-port.ts';
import type { UiRegistryCollection } from '../registry.ts';

/** Source bytes attached to an item before any install plan is allowed to write files. */
export interface UiResolvedItem {
  readonly ref: string;
  /** Actual registry identity when a style replaces a logical component item. */
  readonly sourceRef?: string;
  readonly source: string;
  readonly item: RegistryItem;
  readonly files: readonly (RegistryFile & { readonly content: string })[];
  readonly resolvedDependencies?: readonly string[];
}

/** Embedded registry injection keeps remote tests independent of production component payloads. */
export interface UiRegistryClientDependencies {
  readonly transport?: UiRegistryTransportPort;
  readonly builtin?: () => Promise<
    { readonly registry: Registry; readonly content: Readonly<Record<string, string>> }
  >;
  /** First-party modular packs, resolved as `<namespace>/<item>` alongside the core builtin. */
  readonly packs?: readonly RegistryPack[];
}

/** Shared injected edges for app registry operations and token preset compilation. */
export interface UiRegistryDependencies extends UiRegistryClientDependencies {
  readonly fs: FileSystemPort;
  readonly paths?: UiRegistryPathPort;
  readonly tokenEngine?: TokenEnginePort;
}

/** One request-scoped registry client, with dependency, namespace and source caches. */
export interface UiRegistryClient {
  catalog(namespace?: string): Promise<Registry>;
  /** Read collection membership without item files; remote names and members are qualified. */
  collections(namespace?: string): Promise<readonly UiRegistryCollection[]>;
  item(ref: string): Promise<UiResolvedItem>;
  resolve(refs: readonly string[], theme?: string): Promise<readonly UiResolvedItem[]>;
}

/**
 * Source prefix of an item embedded by a first-party modular pack.
 *
 * `builtin:` names only core builtin items. Style source maps and copy scopes treat the two
 * differently: a pack item keeps its own bytes and relative paths unless a style names its
 * qualified ref.
 */
export const UI_PACK_SOURCE_PREFIX = 'builtin-pack:';

/** Whether a resolved item came from a first-party modular pack rather than the core builtin. */
export function isUiPackItem(entry: Pick<UiResolvedItem, 'source'>): boolean {
  return entry.source.startsWith(UI_PACK_SOURCE_PREFIX);
}

/** Resolve a bare dependency in the registry that declared it, without forwarding cross-origin auth. */
export function uiDependencyReference(owner: UiResolvedItem, dependency: string): string {
  if (/^(https?:|github:|@)/.test(dependency)) return canonicalUiRef(dependency);
  const ownerRef = owner.sourceRef ?? owner.ref;
  const pack = ownerRef.match(packRef)?.[1];
  if (pack) return `${pack}/${dependency}`;
  const namespace = ownerRef.match(namespaceRef)?.[1];
  return namespace
    ? `${namespace}/${dependency}`
    : owner.source.startsWith('builtin:')
    ? dependency
    : new URL(`${dependency}.json`, owner.source).href;
}

const collectionsSchema = z.array(
  z.object({ name: z.string(), items: z.array(z.string()) }).passthrough(),
);
const namespaceRef = /^(@[A-Za-z0-9][A-Za-z0-9_.-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)$/;
/** Pack items use a scoped package namespace, so they never collide with `@name/item` registries. */
const packRef = /^(@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const coreNamespace: typeof FRESH_UI_CORE_REGISTRY_NAMESPACE = '@netscript/fresh-ui';

/**
 * Core builtin items keep their bare name, however a pack, remote registry or command spells them.
 *
 * `@netscript/fresh-ui/card` and `card` name the same installed item in every lifecycle command.
 */
export function canonicalUiRef(ref: string): string {
  const pack = ref.match(packRef);
  return pack?.[1] === coreNamespace ? pack[2] : ref;
}

/** Resolve source catalogs and static item URLs without importing or executing remote modules. */
export async function createUiRegistryClient(
  config: UiConfig,
  deps: UiRegistryClientDependencies,
): Promise<UiRegistryClient> {
  const { isRegistryPackNamespace, validateRegistry, validateRegistryItem } = await import(
    '@netscript/fresh-ui/registry-v2'
  );
  const packs = new Map<string, RegistryPack>();
  for (const pack of deps.packs ?? []) {
    if (!isRegistryPackNamespace(pack.namespace)) {
      throw new Error(`Invalid registry pack namespace: ${pack.namespace}`);
    }
    if (packs.has(pack.namespace)) {
      throw new Error(`Duplicate registry pack namespace: ${pack.namespace}`);
    }
    packs.set(pack.namespace, pack);
  }
  const packSources = new Map<string, Promise<RegistryPackSource>>();
  const packSource = (name: string): Promise<RegistryPackSource> => {
    const pack = packs.get(name);
    if (!pack) return Promise.reject(new Error(`Unknown registry pack: ${name}`));
    if (!packSources.has(name)) {
      packSources.set(
        name,
        pack.load().then((source) => ({
          registry: validateRegistry(source.registry),
          content: source.content,
        })),
      );
    }
    return packSources.get(name)!;
  };
  const responses = new Map<string, Promise<string>>();
  let embedded: ReturnType<NonNullable<UiRegistryClientDependencies['builtin']>> | undefined;
  const builtin = () =>
    embedded ??= deps.builtin
      ? deps.builtin()
      : import('@netscript/fresh-ui/registry').then((module) => ({
        registry: module.freshUiRegistryJson,
        content: module.FRESH_UI_REGISTRY_CONTENT,
      }));
  const collections = async (name?: string): Promise<readonly UiRegistryCollection[]> => {
    const entries = collectionsSchema.parse((await catalog(name)).meta?.collections ?? []);
    // Members use lock names, so a core member spelled `@netscript/fresh-ui/card` matches `card`.
    return name
      ? entries.map((entry) => ({
        name: `${name}/${entry.name}`,
        items: entry.items.map((ref) =>
          canonicalUiRef(/^(https?:|github:|@)/.test(ref) ? ref : `${name}/${ref}`)
        ),
      }))
      : entries.map((entry) => ({ ...entry, items: entry.items.map(canonicalUiRef) }));
  };
  /** Qualified members of `<pack>/<collection>`, mirroring core precedence of collections over items. */
  const packCollection = async (ref: string): Promise<readonly string[] | undefined> => {
    const packed = ref.match(packRef);
    if (!packed || !packs.has(packed[1])) return undefined;
    return (await collections(packed[1])).find((entry) => entry.name === ref)?.items;
  };
  const read = (url: string, headers: Readonly<Record<string, string>>): Promise<string> => {
    if (!deps.transport) throw new Error('Remote registry transport is not configured');
    const key = JSON.stringify([url, headers]);
    if (!responses.has(key)) responses.set(key, deps.transport.read(uiRegistryUrl(url), headers));
    return responses.get(key)!;
  };
  const namespace = (name: string) => {
    const source = config.registries[name];
    if (!source) throw new Error(`Unknown registry namespace: ${name}`);
    const entry = typeof source === 'string'
      ? { url: source, headers: {}, index: undefined }
      : source;
    return {
      ...entry,
      index: entry.index ? uiRegistryUrl(entry.index) : undefined,
      url: uiRegistryUrl(entry.url.replaceAll('{name}', '__item__')).replaceAll(
        '__item__',
        '{name}',
      ),
    };
  };
  const catalogAt = async (
    url: string,
    headers: Readonly<Record<string, string>>,
    visited = new Set<string>(),
  ): Promise<Registry> => {
    if (visited.has(url)) throw new Error('Remote registry include cycle');
    visited.add(url);
    const registry = validateRegistry(parseUiRegistryJson(await read(url, headers)));
    const items = [...registry.items];
    for (const include of registry.include ?? []) {
      if (!safeRemoteSource(include)) throw new Error('Invalid remote registry include');
      const chunk = await catalogAt(new URL(include, url).href, headers, new Set(visited));
      items.push(...chunk.items);
    }
    return validateRegistry({ ...registry, include: undefined, items });
  };
  const catalog = async (name?: string): Promise<Registry> => {
    if (!name || name === coreNamespace) return (await builtin()).registry;
    if (packs.has(name)) return (await packSource(name)).registry;
    const entry = namespace(name);
    return await catalogAt(
      entry.index ?? entry.url.replaceAll('{name}', 'registry'),
      entry.headers,
    );
  };
  const item = async (requested: string): Promise<UiResolvedItem> => {
    const ref = canonicalUiRef(requested);
    const named = ref.match(namespaceRef);
    const packed = named ? null : ref.match(packRef);
    let payload: RegistryItem;
    let source: string;
    let base: string | undefined;
    let packContent: Readonly<Record<string, string>> | undefined;
    let headers: Readonly<Record<string, string>> = {};
    if (named) {
      const entry = namespace(named[1]);
      headers = entry.headers;
      source = uiRegistryUrl(entry.url.replaceAll('{name}', encodeURIComponent(named[2])));
      base = source;
      if (entry.url.includes('{name}')) {
        payload = validateRegistryItem(parseUiRegistryJson(await read(source, headers)));
      } else {
        const registry = await catalogAt(source, headers);
        const found = registry.items.find((candidate) => candidate.name === named[2]);
        if (!found) throw new Error(`Unknown registry item: ${ref}`);
        payload = found;
      }
      if (payload.name !== named[2]) {
        throw new Error('Registry item response does not match the requested name');
      }
    } else if (/^(https?:|github:)/.test(ref)) {
      source = uiRegistryUrl(ref);
      base = source;
      payload = validateRegistryItem(parseUiRegistryJson(await read(source, headers)));
    } else if (packed) {
      const pack = await packSource(packed[1]);
      const found = pack.registry.items.find((candidate) => candidate.name === packed[2]);
      if (!found) throw new Error(`Unknown registry item: ${ref}`);
      payload = found;
      packContent = pack.content;
      source = `${UI_PACK_SOURCE_PREFIX}${ref}`;
    } else {
      if (ref.startsWith('@')) throw new Error('Invalid namespaced registry item reference');
      const built = await builtin();
      const found = built.registry.items.find((candidate) => candidate.name === ref);
      if (!found) throw missingRegistryItem(ref, `Unknown registry item or collection: ${ref}`);
      payload = found;
      source = `builtin:${ref}`;
    }
    const files = await Promise.all((payload.files ?? []).map(async (file) => {
      if (!safeRemoteSource(file.path)) {
        throw new Error('Registry file source must be a safe relative path');
      }
      let content = file.content;
      if (content === undefined && base) {
        content = await read(new URL(file.path, base).href, headers);
      }
      if (content === undefined && packContent) {
        // Pack bytes never fall back to the core carrier, even when a path coincides.
        content = packContent[file.path];
      } else if (content === undefined) {
        const key = file.path.startsWith('packages/fresh-ui/')
          ? file.path.slice('packages/fresh-ui/'.length)
          : `../../${file.path}`;
        const embeddedContent = (await builtin()).content;
        content = embeddedContent[file.path] ?? embeddedContent[key];
      }
      if (content === undefined) {
        throw new Error(`Registry source content is missing: ${file.path}`);
      }
      return { ...file, content };
    }));
    return { ref, source, item: payload, files };
  };
  return {
    catalog,
    collections,
    item,
    resolve: async (requested, requestedTheme) => {
      const theme = requestedTheme === undefined ? undefined : canonicalUiRef(requestedTheme);
      const result: UiResolvedItem[] = [];
      const replacements = new Map<string, string>();
      if (theme && (await item(theme)).item.type !== 'registry:theme') {
        throw new Error('Theme override must name a registry:theme item');
      }
      const visiting = new Set<string>();
      const visited = new Set<string>();
      const visit = async (dependency: string): Promise<void> => {
        const ref = canonicalUiRef(dependency);
        if (visited.has(ref)) return;
        if (visiting.has(ref)) throw new Error(`Registry dependency cycle: ${ref}`);
        if (visited.size + visiting.size >= 256) {
          throw new Error('Registry dependency graph exceeds 256 items');
        }
        visiting.add(ref);
        const resolved = await item(ref);
        if (theme && resolved.item.type === 'registry:theme' && ref !== theme) {
          replacements.set(ref, theme);
          await visit(theme);
          visiting.delete(ref);
          visited.add(ref);
          return;
        }
        for (const dependency of resolved.item.registryDependencies ?? []) {
          await visit(uiDependencyReference(resolved, dependency));
        }
        visiting.delete(ref);
        visited.add(ref);
        result.push(resolved);
      };
      for (const ref of requested.map(canonicalUiRef)) {
        if (/^(https?:|github:|@)/.test(ref)) {
          const members = await packCollection(ref);
          if (members) { for (const name of members) await visit(name); }
          else await visit(ref);
          continue;
        }
        const collection = (await collections()).find((entry) => entry.name === ref);
        if (collection) { for (const name of collection.items) await visit(name); }
        else await visit(ref);
      }
      return result.map((entry) => ({
        ...entry,
        resolvedDependencies: (entry.item.registryDependencies ?? [])
          .map((dependency) => uiDependencyReference(entry, dependency)).map((dependency) =>
            replacements.get(dependency) ?? dependency
          ),
      }));
    },
  };
}

/** URL normalization must not turn an encoded source segment into parent traversal. */
function safeRemoteSource(path: string): boolean {
  try {
    return isUiRelativePath(path) && isUiRelativePath(decodeURIComponent(path));
  } catch {
    return false;
  }
}

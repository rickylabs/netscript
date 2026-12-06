import { basename, dirname, normalize, relative, resolve } from '@std/path';
import type { RegistryFile } from '@netscript/fresh-ui/registry-v2';
import { APP_TOKEN_FILES } from '@netscript/fresh-ui/token-config';
import { TOKEN_CONFIG_FILE } from '../../../domain/tokens/token-config.ts';
import {
  isUiRelativePath,
  UI_CONFIG_FILE,
  UI_LOCK_FILE,
  type UiConfig,
} from '../../../domain/ui/ui-config.ts';
import {
  matchPathAlias,
  type PathAlias,
  resolveLexicalContainedPath,
} from '../../paths/path-containment.ts';
import { rewriteRegistryImports } from '../registry.ts';
import { isUiPackItem, UI_PACK_SOURCE_PREFIX, type UiResolvedItem } from './registry-client.ts';

/** Planned app-owned file with provenance kept separate from its rewritten bytes. */
export interface UiCopyFile {
  readonly owner: string;
  readonly source: string;
  readonly target: string;
  readonly content: string;
  readonly managed: boolean;
}

/** The app's configured aliases as shared-resolver prefixes, for example `@ui/` → `components/ui/`. */
export function uiPathAliases(config: UiConfig): readonly PathAlias[] {
  return Object.entries(config.aliases).map(([alias, directory]) =>
    [`@${alias}/`, `${directory}/`] as const
  );
}

/**
 * Resolve upstream and legacy target placeholders through the selected app's aliases.
 *
 * Containment is decided by the shared path-containment resolver, so an absolute, parent-escaping
 * or alias-escaping target is a `PathContainmentError` before the stricter registry path format is
 * checked. Physical containment is proven again wherever the target is read or written.
 */
export function uiTargetPath(root: string, file: RegistryFile, config: UiConfig): string {
  const aliases = config.aliases;
  const defaultDirectory = file.path.endsWith('.css')
    ? `${aliases.assets}/ui`
    : file.type === 'registry:lib'
    ? aliases.lib
    : file.type === 'registry:hook'
    ? aliases.hooks
    : file.type === 'registry:theme' || file.type === 'registry:style'
    ? aliases.assets
    : aliases.ui;
  const target = file.target ??
    `${defaultDirectory}/${basename(file.path).replace(/\.template$/, '')}`;
  // `~/` names the app root and aliases still apply after it. Expanding it inside the resolver
  // keeps the author's target, `~/` included, in any containment error.
  const appAliases = uiPathAliases(config);
  const prefixes: readonly PathAlias[] = [
    ...appAliases,
    ...appAliases.map(([prefix, directory]) => [`~/${prefix}`, directory] as const),
    ['~/', ''],
  ];
  const path = resolveLexicalContainedPath(root, target, prefixes);
  const alias = matchPathAlias(target, prefixes);
  const expanded = alias ? `${alias[1]}${target.slice(alias[0].length)}` : target;
  if (expanded.startsWith('@') || !isUiRelativePath(expanded)) {
    throw new Error('Invalid registry destination path');
  }
  const local = relative(resolve(root), path).replaceAll('\\', '/');
  if (
    local.toLowerCase() === UI_CONFIG_FILE || local.toLowerCase() === UI_LOCK_FILE ||
    local.toLowerCase() === TOKEN_CONFIG_FILE
  ) {
    throw new Error('Registry files cannot replace app registry metadata or escape the app');
  }
  return local;
}

/** Isolate source-relative imports from other registries with coincidentally identical paths. */
function sourceScope(entry: UiResolvedItem): string {
  const ref = entry.sourceRef ?? entry.ref;
  if (entry.source.startsWith('builtin:')) return 'builtin';
  // Modular packs are embedded too, but their relative paths belong to the pack.
  if (isUiPackItem(entry)) return `${UI_PACK_SOURCE_PREFIX}${ref.slice(0, ref.lastIndexOf('/'))}`;
  if (ref.startsWith('@')) return ref.slice(0, ref.indexOf('/'));
  return new URL('.', entry.source).href;
}

/** Prepare file destinations and imports, rejecting conflicting payloads before any writes. */
export function planUiCopies(
  root: string,
  items: readonly UiResolvedItem[],
  config: UiConfig,
): readonly UiCopyFile[] {
  // Match nested upstream aliases before their parents, regardless of config schema order.
  const aliases = Object.entries(config.aliases).flatMap(([alias, directory]) =>
    [`@${alias}/`, `@/${alias === 'ui' ? 'components/ui' : alias}/`]
      .map((prefix) => ({ prefix, directory }))
  ).sort((a, b) => b.prefix.length - a.prefix.length);
  const scopes = new Map<string, Map<string, string>>();
  for (const entry of items) {
    const key = sourceScope(entry);
    if (!scopes.has(key)) scopes.set(key, new Map());
    const sources = scopes.get(key)!;
    for (const file of entry.files) {
      const target = resolve(root, uiTargetPath(root, file, config));
      sources.set(normalize(file.path), target);
      if (file.path.startsWith('packages/fresh-ui/')) {
        sources.set(normalize(file.path.slice('packages/fresh-ui/'.length)), target);
      }
    }
  }
  const allTargets = new Set([...scopes.values()].flatMap((scope) => [...scope.values()]));
  const destinations = new Map<string, string>();
  const files: UiCopyFile[] = [];
  for (const entry of items) {
    const sources = scopes.get(sourceScope(entry))!;
    for (const file of entry.files) {
      const target = uiTargetPath(root, file, config);
      let content = file.content;
      if (/\.[cm]?[jt]sx?(?:\.template)?$/.test(file.path)) {
        content = rewriteRegistryImports(
          content,
          file.path,
          resolve(root, target),
          undefined,
          sources,
        );
        content = content.replace(
          /(\b(?:from|import)\s*(?:\(\s*)?['"])([^'"]+)(['"])/g,
          (_match, open: string, specifier: string, close: string) => {
            const alias = aliases.find(({ prefix }) => specifier.startsWith(prefix));
            if (!alias) return open + specifier + close;
            let mapped = resolve(root, alias.directory, specifier.slice(alias.prefix.length));
            if (!allTargets.has(mapped)) {
              mapped = ['.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx'].map((extension) =>
                mapped + extension
              ).find((candidate) =>
                allTargets.has(candidate)
              ) ?? mapped;
            }
            let next = relative(dirname(resolve(root, target)), mapped).replaceAll('\\', '/');
            if (!next.startsWith('.')) next = `./${next}`;
            return open + next + close;
          },
        );
      }
      const existing = destinations.get(target);
      if (existing !== undefined && existing !== content) {
        throw new Error(`Registry target collision: ${target}`);
      }
      destinations.set(target, content);
      const managed = ['styles.css', ...APP_TOKEN_FILES]
        .some((name) => resolve(root, target) === resolve(root, config.aliases.assets, name));
      files.push({ owner: entry.ref, source: file.path, target, content, managed });
    }
  }
  return files;
}

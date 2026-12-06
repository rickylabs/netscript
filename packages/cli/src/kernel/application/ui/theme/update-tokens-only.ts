import { resolve } from '@std/path';
import { TOKEN_PRESET_FILE } from '../../../domain/tokens/token-config.ts';
import { uiContentHash } from '../../../domain/ui/ui-lock.ts';
import { createPathContainment } from '../../paths/path-containment.ts';
import { assertTokenApp, readTokenConfig } from '../../tokens/token-files.ts';
import { readUiConfig, readUiLock, writeUiMetadata } from '../v2/config-lock.ts';
import { uiTargetPath } from '../v2/copy-files.ts';
import {
  canonicalUiRef,
  createUiRegistryClient,
  type UiRegistryDependencies,
} from '../v2/registry-client.ts';
import { planUiWrites } from '../v2/ui-write-plan.ts';

/** Delimiter opening the CLI-managed upstream token section in `assets/tokens.css`. */
export const MANAGED_TOKENS_START_MARKER = '/* netscript:managed-tokens:start */';

/** Delimiter closing the CLI-managed upstream token section in `assets/tokens.css`. */
export const MANAGED_TOKENS_END_MARKER = '/* netscript:managed-tokens:end */';

const BRAND_THEME_START_MARKER = '/* netscript:brand-theme:start */';
const BRAND_THEME_END_MARKER = '/* netscript:brand-theme:end */';

/** Input for updating only the managed token block of a Fresh application. */
export interface UpdateTokensOnlyInput {
  readonly root: string;
  /** Optional registry theme item name (e.g. `theme-seed` or `theme-studio-utility`). */
  readonly name?: string;
  /** Report changes without writing files. */
  readonly dryRun?: boolean;
}

/** Structured change report returned by `updateUiTokensOnly`. */
export interface UpdateTokensOnlyResult {
  readonly theme: string;
  readonly target: string;
  readonly dryRun: boolean;
  readonly changed: boolean;
  readonly wrappedLegacyFile: boolean;
  readonly preservedCustomCss: boolean;
  readonly addedTokens: readonly string[];
  readonly updatedTokens: readonly string[];
  readonly removedTokens: readonly string[];
}

interface TopLevelSegment {
  readonly kind: 'comment' | 'rule' | 'at-rule';
  readonly raw: string;
  readonly header: string;
  readonly body: string;
}

/** Result of merging an upstream token stylesheet into an existing `assets/tokens.css`. */
export interface ManagedTokensMergeResult {
  readonly css: string;
  readonly changed: boolean;
  readonly wrappedLegacyFile: boolean;
  readonly preservedCustomCss: boolean;
  readonly addedTokens: readonly string[];
  readonly updatedTokens: readonly string[];
  readonly removedTokens: readonly string[];
}

function normalizeSelector(selector: string): string {
  return selector.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
}

function parseTopLevelSegments(css: string): TopLevelSegment[] {
  const segments: TopLevelSegment[] = [];
  let i = 0;
  const len = css.length;

  while (i < len) {
    while (i < len && /\s/.test(css[i])) i++;
    if (i >= len) break;

    if (css[i] === '/' && css[i + 1] === '*') {
      const start = i;
      const close = css.indexOf('*/', i + 2);
      i = close === -1 ? len : close + 2;
      segments.push({ kind: 'comment', raw: css.slice(start, i), header: '', body: '' });
      continue;
    }

    const start = i;
    let inString: string | null = null;
    let braceStart = -1;
    while (i < len) {
      const ch = css[i];
      if (inString) {
        if (ch === '\\') i += 2;
        else {
          if (ch === inString) inString = null;
          i++;
        }
        continue;
      }
      if (ch === '/' && css[i + 1] === '*') {
        const close = css.indexOf('*/', i + 2);
        i = close === -1 ? len : close + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inString = ch;
        i++;
        continue;
      }
      if (ch === '{') {
        braceStart = i;
        break;
      }
      if (ch === ';') {
        i++;
        segments.push({
          kind: 'at-rule',
          raw: css.slice(start, i),
          header: normalizeSelector(css.slice(start, i)),
          body: '',
        });
        braceStart = -2;
        break;
      }
      i++;
    }
    if (braceStart === -2) continue;
    if (braceStart === -1) {
      const raw = css.slice(start).trim();
      if (raw) segments.push({ kind: 'rule', raw, header: normalizeSelector(raw), body: '' });
      break;
    }

    const header = normalizeSelector(css.slice(start, braceStart));
    let depth = 0;
    inString = null;
    while (i < len) {
      const ch = css[i];
      if (inString) {
        if (ch === '\\') i += 2;
        else {
          if (ch === inString) inString = null;
          i++;
        }
        continue;
      }
      if (ch === '/' && css[i + 1] === '*') {
        const close = css.indexOf('*/', i + 2);
        i = close === -1 ? len : close + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inString = ch;
        i++;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      }
      i++;
    }
    const raw = css.slice(start, i);
    const body = css.slice(braceStart + 1, i - 1);
    segments.push({
      kind: header.startsWith('@') ? 'at-rule' : 'rule',
      raw,
      header,
      body,
    });
  }
  return segments;
}

function parseDeclarations(body: string): { property: string; value: string; raw: string }[] {
  const cleaned = body.replace(/\/\*[\s\S]*?\*\//g, '');
  const declarations: { property: string; value: string; raw: string }[] = [];
  let start = 0;
  let depth = 0;
  let inString: string | null = null;
  for (let i = 0; i <= cleaned.length; i++) {
    const ch = cleaned[i];
    if (i < cleaned.length) {
      if (inString) {
        if (ch === '\\') i++;
        else if (ch === inString) inString = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inString = ch;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch !== ';' || depth > 0) continue;
    }
    const raw = cleaned.slice(start, i).trim();
    start = i + 1;
    if (!raw) continue;
    const colon = raw.indexOf(':');
    if (colon === -1) continue;
    const property = raw.slice(0, colon).trim();
    const value = raw.slice(colon + 1).trim();
    if (property && value) declarations.push({ property, value, raw });
  }
  return declarations;
}

function extractManagedTokenSignatures(css: string): Map<string, string> {
  const buckets = new Map<string, string[]>();
  const recordBody = (scope: string, body: string) => {
    for (const decl of parseDeclarations(body)) {
      if (!decl.property.startsWith('--ns-')) continue;
      const list = buckets.get(decl.property) ?? [];
      list.push(`${scope}=${decl.value}`);
      buckets.set(decl.property, list);
    }
  };
  for (const segment of parseTopLevelSegments(css)) {
    if (segment.kind === 'rule') {
      recordBody(segment.header, segment.body);
    } else if (segment.kind === 'at-rule' && segment.body) {
      for (const nested of parseTopLevelSegments(segment.body)) {
        if (nested.kind === 'rule') {
          recordBody(`${segment.header}|${nested.header}`, nested.body);
        }
      }
    }
  }
  const result = new Map<string, string>();
  for (const [name, entries] of buckets) {
    result.set(name, entries.join(';'));
  }
  return result;
}

function computeTokenDiff(previousCss: string, nextCss: string): {
  readonly addedTokens: readonly string[];
  readonly updatedTokens: readonly string[];
  readonly removedTokens: readonly string[];
} {
  const before = extractManagedTokenSignatures(previousCss);
  const after = extractManagedTokenSignatures(nextCss);
  const added: string[] = [];
  const updated: string[] = [];
  const removed: string[] = [];
  for (const [name, value] of after) {
    if (!before.has(name)) added.push(name);
    else if (before.get(name) !== value) updated.push(name);
  }
  for (const name of before.keys()) {
    if (!after.has(name)) removed.push(name);
  }
  added.sort();
  updated.sort();
  removed.sort();
  return { addedTokens: added, updatedTokens: updated, removedTokens: removed };
}

function extractBrandSection(css: string): {
  readonly withoutBrand: string;
  readonly brandSection: string;
} {
  const start = css.indexOf(BRAND_THEME_START_MARKER);
  const end = css.indexOf(BRAND_THEME_END_MARKER);
  if (start === -1 && end === -1) return { withoutBrand: css, brandSection: '' };
  if (
    start === -1 || end === -1 || end < start ||
    css.lastIndexOf(BRAND_THEME_START_MARKER) !== start ||
    css.lastIndexOf(BRAND_THEME_END_MARKER) !== end
  ) {
    throw new Error(
      `Malformed brand theme markers in assets/tokens.css; expected matching "${BRAND_THEME_START_MARKER}" and "${BRAND_THEME_END_MARKER}".`,
    );
  }
  const endPos = end + BRAND_THEME_END_MARKER.length;
  const brandSection = css.slice(start, endPos).trim();
  const withoutBrand = `${css.slice(0, start).trimEnd()}\n${css.slice(endPos).trimStart()}`.trim();
  return { withoutBrand, brandSection };
}

function isManagedTokenSelector(header: string): boolean {
  return header === ':root' ||
    header === "[data-theme='dark']" ||
    header === '[data-theme="dark"]' ||
    header === "[data-theme='ns-one']" ||
    header === '[data-theme="ns-one"]' ||
    header.startsWith(":root, [data-theme='") ||
    header.startsWith(':root, [data-theme="') ||
    header.startsWith("[data-theme='") && header.includes('[data-flavor=') ||
    header.startsWith('[data-theme="') && header.includes('[data-flavor=');
}

function isManagedSupportsBlock(segment: TopLevelSegment): boolean {
  if (segment.kind !== 'at-rule' || !segment.header.startsWith('@supports')) return false;
  const nested = parseTopLevelSegments(segment.body);
  if (!nested.length) return false;
  return nested.every((child) => {
    if (child.kind === 'comment') return true;
    if (child.kind !== 'rule' || !isManagedTokenSelector(child.header)) return false;
    const decls = parseDeclarations(child.body);
    return decls.every((decl) =>
      decl.property.startsWith('--ns-') || decl.property === 'color-scheme'
    );
  });
}

function isManagedSeedHeaderComment(comment: string): boolean {
  return comment.includes('Initial token seed for @netscript/fresh-ui') ||
    comment.includes('Generated by') ||
    comment.includes('Style Dictionary') ||
    comment.includes('Do not edit directly');
}

/**
 * Replace only the managed token block in `existingCss` with `upstreamTokensCss`, keeping all
 * app-owned CSS outside the managed block intact and reporting token-level changes.
 */
export function mergeManagedTokensCss(
  existingCss: string,
  upstreamTokensCss: string,
): ManagedTokensMergeResult {
  const managedInner = upstreamTokensCss.trimEnd();
  const managedBlock =
    `${MANAGED_TOKENS_START_MARKER}\n${managedInner}\n${MANAGED_TOKENS_END_MARKER}`;

  const hasStart = existingCss.includes(MANAGED_TOKENS_START_MARKER);
  const hasEnd = existingCss.includes(MANAGED_TOKENS_END_MARKER);
  if (hasStart || hasEnd) {
    const start = existingCss.indexOf(MANAGED_TOKENS_START_MARKER);
    const end = existingCss.indexOf(MANAGED_TOKENS_END_MARKER);
    if (
      start === -1 || end === -1 || end < start ||
      existingCss.lastIndexOf(MANAGED_TOKENS_START_MARKER) !== start ||
      existingCss.lastIndexOf(MANAGED_TOKENS_END_MARKER) !== end
    ) {
      throw new Error(
        `Malformed managed token markers in assets/tokens.css; expected matching "${MANAGED_TOKENS_START_MARKER}" and "${MANAGED_TOKENS_END_MARKER}".`,
      );
    }
    const previousManaged = existingCss.slice(start + MANAGED_TOKENS_START_MARKER.length, end)
      .trim();
    const before = existingCss.slice(0, start);
    const after = existingCss.slice(end + MANAGED_TOKENS_END_MARKER.length);
    const nextCss = after.length > 0
      ? `${before}${managedBlock}${after}`
      : `${before}${managedBlock}\n`;
    const diff = computeTokenDiff(previousManaged, managedInner);
    return {
      css: nextCss,
      changed: nextCss !== existingCss,
      wrappedLegacyFile: false,
      preservedCustomCss: before.trim().length > 0 || after.trim().length > 0,
      ...diff,
    };
  }

  // Pre-marker file (legacy <= 0.0.8 or pre-marker v2 tokens.css):
  // Separate managed NetScript seed blocks from app-owned rules, brand blocks, and custom variables.
  const { withoutBrand, brandSection } = extractBrandSection(existingCss);
  const segments = parseTopLevelSegments(withoutBrand);
  const isV2Format = withoutBrand.includes('[data-flavor=') ||
    withoutBrand.includes("[data-theme='ns-one']") ||
    withoutBrand.includes('[data-theme="ns-one"]');

  // Count how many times each managed selector is expected in the seed format.
  const expectedCounts = new Map<string, number>();
  if (isV2Format) {
    for (const seg of parseTopLevelSegments(managedInner)) {
      if (seg.kind === 'rule' && isManagedTokenSelector(seg.header)) {
        expectedCounts.set(seg.header, (expectedCounts.get(seg.header) ?? 0) + 1);
      }
    }
  } else {
    expectedCounts.set(':root', 1);
    expectedCounts.set("[data-theme='dark']", 1);
    expectedCounts.set('[data-theme="dark"]', 1);
  }

  const seenCounts = new Map<string, number>();
  const managedParts: string[] = [];
  const preservedParts: string[] = [];
  const extractedInlineCustom: { selector: string; declarations: string[] }[] = [];
  const pendingComments: string[] = [];

  for (const segment of segments) {
    if (segment.kind === 'comment') {
      if (!isManagedSeedHeaderComment(segment.raw)) {
        pendingComments.push(segment.raw);
      }
      continue;
    }

    if (isManagedSupportsBlock(segment)) {
      pendingComments.length = 0;
      managedParts.push(segment.raw);
      continue;
    }

    if (segment.kind === 'rule' && isManagedTokenSelector(segment.header)) {
      const seen = seenCounts.get(segment.header) ?? 0;
      const expected = expectedCounts.get(segment.header) ?? (isV2Format ? 1 : 0);
      if (seen < expected) {
        seenCounts.set(segment.header, seen + 1);
        pendingComments.length = 0;
        managedParts.push(segment.raw);

        // Preserve any non-`--ns-*` app-owned custom properties declared inside the seed block.
        const customDecls = parseDeclarations(segment.body)
          .filter((decl) => !decl.property.startsWith('--ns-') && decl.property !== 'color-scheme')
          .map((decl) => `  ${decl.property}: ${decl.value};`);
        if (customDecls.length > 0) {
          extractedInlineCustom.push({ selector: segment.header, declarations: customDecls });
        }
        continue;
      }
    }

    if (pendingComments.length > 0) {
      preservedParts.push(...pendingComments);
      pendingComments.length = 0;
    }
    preservedParts.push(segment.raw);
  }
  if (pendingComments.length > 0) {
    preservedParts.push(...pendingComments);
  }

  for (const entry of extractedInlineCustom) {
    preservedParts.push(`${entry.selector} {\n${entry.declarations.join('\n')}\n}`);
  }
  if (brandSection) {
    preservedParts.push(brandSection);
  }

  const trailing = preservedParts.length > 0 ? `\n\n${preservedParts.join('\n\n')}\n` : '\n';
  const nextCss = `${managedBlock}${trailing}`;
  const previousManagedCss = managedParts.join('\n\n');
  const diff = computeTokenDiff(previousManagedCss, managedInner);

  return {
    css: nextCss,
    changed: nextCss !== existingCss,
    wrappedLegacyFile: true,
    preservedCustomCss: preservedParts.length > 0,
    ...diff,
  };
}

/**
 * Upgrade only the managed token block in an app's `assets/tokens.css`, keeping local token edits
 * outside that block intact and reporting what changed.
 *
 * Works both on v2 apps and on pre-marker <= 0.0.8 scaffolded apps without requiring a lock file.
 * Every file read and write is proven contained through `createPathContainment`.
 */
export async function updateUiTokensOnly(
  input: UpdateTokensOnlyInput,
  deps: UiRegistryDependencies,
): Promise<UpdateTokensOnlyResult> {
  const root = resolve(input.root);
  const project = await createPathContainment(root, { fs: deps.fs });
  await assertTokenApp(root, deps.fs, project);

  const config = await readUiConfig(root, deps.fs);
  const client = await createUiRegistryClient(config, deps);
  const lock = await readUiLock(root, deps.fs);

  let themeName: string;
  if (input.name) {
    themeName = canonicalUiRef(input.name);
  } else {
    const tokenConfig = await readTokenConfig(root, deps.fs, project);
    const catalog = await client.catalog();
    const hasTheme = (candidate: string) =>
      catalog.items.some((item) => item.name === candidate && item.type === 'registry:theme');

    let inferred: string | undefined;
    if (tokenConfig?.preset && hasTheme(`theme-${tokenConfig.preset}`)) {
      inferred = `theme-${tokenConfig.preset}`;
    }
    if (!inferred) {
      const presetPath =
        (await project.resolve(`${config.aliases.assets}/${TOKEN_PRESET_FILE}`)).path;
      if (await deps.fs.exists(presetPath)) {
        try {
          const parsed = JSON.parse(await deps.fs.readFile(presetPath)) as { id?: unknown };
          if (typeof parsed.id === 'string' && hasTheme(`theme-${parsed.id}`)) {
            inferred = `theme-${parsed.id}`;
          }
        } catch {
          // Fall through to lock or default theme-seed.
        }
      }
    }
    if (!inferred && lock) {
      const lockedTheme = Object.entries(lock.items).find(([, entry]) =>
        entry.type === 'registry:theme'
      )?.[0];
      if (lockedTheme) inferred = lockedTheme;
    }
    themeName = inferred ?? 'theme-seed';
  }

  const resolvedTheme = await client.item(themeName);
  if (resolvedTheme.item.type !== 'registry:theme') {
    throw new Error(
      `--tokens-only only applies to registry:theme items (received '${themeName}' of type '${resolvedTheme.item.type}').`,
    );
  }

  const target = `${config.aliases.assets}/tokens.css`;
  const upstreamFile = resolvedTheme.files.find((file) =>
    file.target === '@assets/tokens.css' || uiTargetPath(root, file, config) === target
  );
  if (!upstreamFile) {
    throw new Error(`Registry theme '${themeName}' does not provide ${target}.`);
  }

  // Resolve target physically through the shared containment resolver before reading or writing.
  const contained = await project.resolve(target);
  if (!await deps.fs.exists(contained.path)) {
    throw new Error(
      `Missing ${target}. Run \`netscript ui:init\` or \`netscript ui:add ${themeName}\` first.`,
    );
  }
  const existingCss = await deps.fs.readFile(contained.path);
  const merged = mergeManagedTokensCss(existingCss, upstreamFile.content);
  const dryRun = Boolean(input.dryRun);

  if (!dryRun && merged.changed) {
    const plan = planUiWrites(root, deps.fs);
    await plan.fs.writeFile(contained.path, merged.css);
    if (lock) {
      const nextLock = structuredClone(lock);
      let lockTouched = false;
      for (const item of Object.values(nextLock.items)) {
        for (const file of item.files) {
          if (file.managed && file.target === target) {
            file.content = merged.css;
            file.hash = await uiContentHash(merged.css);
            lockTouched = true;
          }
        }
      }
      if (lockTouched) {
        await writeUiMetadata(root, config, nextLock, plan.fs);
      }
    }
    await plan.commit(deps.paths);
  }

  return {
    theme: themeName,
    target,
    dryRun,
    changed: merged.changed,
    wrappedLegacyFile: merged.wrappedLegacyFile,
    preservedCustomCss: merged.preservedCustomCss,
    addedTokens: merged.addedTokens,
    updatedTokens: merged.updatedTokens,
    removedTokens: merged.removedTokens,
  };
}

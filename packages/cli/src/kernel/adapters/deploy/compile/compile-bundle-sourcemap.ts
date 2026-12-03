/**
 * @module deploy/compile/compile-bundle-sourcemap
 *
 * Verifies ownership of surviving relative `new URL(..., import.meta.url)`
 * and dynamic `import.meta.url` references in `deno bundle` outputs using the
 * emitted ECMA-426 Source Map v3 before rewrites or bundling acceptance.
 */

import { dirname, fromFileUrl, isAbsolute, normalize, relative, resolve } from '@std/path';

const LITERAL_IMPORT_META_URL_PATTERN =
  /new\s+URL\(\s*(['"`])([^'"`$\r\n]+)\1\s*,\s*import\.meta\.url\s*,?\s*\)/g;

const BARE_IMPORT_META_URL_PATTERN = /\bimport\.meta\.url\b/g;

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LUT = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE64_CHARS.length; i += 1) {
  BASE64_LUT[BASE64_CHARS.charCodeAt(i)] = i;
}

interface SourceSegment {
  readonly genCol: number;
  readonly sourceIdx: number;
}

interface ParsedSourceMapV3 {
  readonly sourceRoot: string;
  readonly sources: readonly (string | null)[];
  readonly lines: readonly SourceSegment[][];
}

interface RelativeUrlCallsite {
  readonly start: number;
  readonly end: number;
  readonly quote: string;
  readonly spec: string;
  readonly cleanSpec: string;
  readonly absTarget: string;
  readonly bundleDefaultAbs: string;
}

/** Outcome of verifying and rewriting relative `import.meta.url` calls in a bundle. */
export type BundleMetaUrlVerificationResult =
  | { readonly ok: true; readonly content: string; readonly modified: boolean }
  | { readonly ok: false; readonly skipReason: string };

function decodeVlqSegment(segment: string): number[] | null {
  const values: number[] = [];
  let index = 0;
  while (index < segment.length) {
    let result = 0;
    let shift = 0;
    while (true) {
      if (index >= segment.length) return null;
      const code = segment.charCodeAt(index);
      index += 1;
      const digit = code < 128 ? BASE64_LUT[code] : -1;
      if (digit < 0) return null;
      result |= (digit & 31) << shift;
      shift += 5;
      if ((digit & 32) === 0) break;
    }
    const negative = (result & 1) === 1;
    const magnitude = result >> 1;
    values.push(negative ? -magnitude : magnitude);
  }
  return values.length > 0 ? values : null;
}

function parseSourceMapV3(jsonText: string): ParsedSourceMapV3 | null {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.sources) || typeof record.mappings !== 'string') {
    return null;
  }

  const sources: (string | null)[] = record.sources.map((entry) =>
    typeof entry === 'string' ? entry : null
  );
  const sourceRoot = typeof record.sourceRoot === 'string' ? record.sourceRoot : '';
  const rawLines = record.mappings.split(';');
  const lines: SourceSegment[][] = [];
  let sourceIdx = 0;

  for (const rawLine of rawLines) {
    let genCol = 0;
    const segments: SourceSegment[] = [];
    if (rawLine.length > 0) {
      for (const rawSegment of rawLine.split(',')) {
        if (rawSegment.length === 0) continue;
        const fields = decodeVlqSegment(rawSegment);
        if (!fields) return null;
        genCol += fields[0];
        if (fields.length >= 4) {
          sourceIdx += fields[1];
          segments.push({ genCol, sourceIdx });
        } else {
          segments.push({ genCol, sourceIdx: -1 });
        }
      }
    }
    lines.push(segments);
  }

  return { sourceRoot, sources, lines };
}

function computeLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLineCol(
  lineStarts: readonly number[],
  offset: number,
): { readonly line: number; readonly col: number } {
  let lo = 0;
  let hi = lineStarts.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return { line: best, col: offset - lineStarts[best] };
}

function lookupSourceAt(map: ParsedSourceMapV3, line: number, col: number): string | null {
  if (line < 0 || line >= map.lines.length) return null;
  const segments = map.lines[line];
  let lo = 0;
  let hi = segments.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].genCol <= col) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best === -1) return null;
  const idx = segments[best].sourceIdx;
  if (idx < 0 || idx >= map.sources.length) return null;
  const src = map.sources[idx];
  if (!src) return null;
  if (map.sourceRoot && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith('/')) {
    return `${map.sourceRoot}${src}`;
  }
  return src;
}

function resolveLocalSourcePath(bundleDir: string, sourceRef: string): string | null {
  if (sourceRef.startsWith('file://')) {
    try {
      return resolve(fromFileUrl(sourceRef));
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(sourceRef)) {
    return null;
  }
  return resolve(bundleDir, sourceRef);
}

function resolveOriginAtOffset(
  map: ParsedSourceMapV3,
  lineStarts: readonly number[],
  bundleDir: string,
  offset: number,
): string | null {
  const pos = offsetToLineCol(lineStarts, offset);
  const src = lookupSourceAt(map, pos.line, pos.col);
  if (!src) return null;
  return resolveLocalSourcePath(bundleDir, src);
}

function isInsideSpans(
  spans: ReadonlyArray<readonly [number, number]>,
  offset: number,
): boolean {
  for (const [start, end] of spans) {
    if (offset >= start && offset < end) return true;
  }
  return false;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    const stat = await Deno.stat(path);
    return stat.isFile;
  } catch {
    return false;
  }
}

/**
 * Verify every surviving `import.meta.url` occurrence in `rawContent` against the
 * emitted Source Map v3, rejecting ambiguous/unverified/cross-directory dynamic
 * usages and rewriting unambiguous relative `new URL(..., import.meta.url)`
 * calls relative to `bundleDir`.
 */
export async function verifyAndRewriteBundleMetaUrls(
  rawContent: string,
  sourceMapJson: string | null,
  bundleDir: string,
): Promise<BundleMetaUrlVerificationResult> {
  if (!/\bimport\.meta\.url\b/.test(rawContent)) {
    return { ok: true, content: rawContent, modified: false };
  }
  if (!sourceMapJson) {
    return {
      ok: false,
      skipReason: 'missing source map to verify import.meta.url ownership in bundle output',
    };
  }
  const sourceMap = parseSourceMapV3(sourceMapJson);
  if (!sourceMap) {
    return {
      ok: false,
      skipReason: 'invalid source map to verify import.meta.url ownership in bundle output',
    };
  }

  const resolvedBundleDir = resolve(bundleDir);
  const lineStarts = computeLineStarts(rawContent);
  const literalSpans: Array<readonly [number, number]> = [];
  const targetsBySpec = new Map<string, Set<string>>();
  const callsites: RelativeUrlCallsite[] = [];

  const literalRegex = new RegExp(
    LITERAL_IMPORT_META_URL_PATTERN.source,
    LITERAL_IMPORT_META_URL_PATTERN.flags,
  );
  for (const match of rawContent.matchAll(literalRegex)) {
    const full = match[0];
    const quote = match[1];
    const spec = match[2];
    const start = match.index ?? -1;
    if (start < 0 || !quote || !spec) continue;
    const end = start + full.length;
    literalSpans.push([start, end]);

    const cleanSpec = spec.split('?')[0].split('#')[0];
    if (!cleanSpec || /^[a-z]+:/i.test(cleanSpec)) continue;

    const metaOffset = start + full.lastIndexOf('import.meta.url');
    const startOrigin = resolveOriginAtOffset(sourceMap, lineStarts, resolvedBundleDir, start);
    const metaOrigin = resolveOriginAtOffset(
      sourceMap,
      lineStarts,
      resolvedBundleDir,
      metaOffset,
    );
    if (!startOrigin || !metaOrigin || dirname(startOrigin) !== dirname(metaOrigin)) {
      return {
        ok: false,
        skipReason: 'unverified relative import.meta.url ownership in bundle output',
      };
    }

    const originDir = dirname(startOrigin);
    const absTarget = isAbsolute(cleanSpec) ? normalize(cleanSpec) : resolve(originDir, cleanSpec);
    const bundleDefaultAbs = isAbsolute(cleanSpec)
      ? normalize(cleanSpec)
      : resolve(resolvedBundleDir, cleanSpec);

    let targets = targetsBySpec.get(spec);
    if (!targets) {
      targets = new Set<string>();
      targetsBySpec.set(spec, targets);
    }
    targets.add(absTarget);
    callsites.push({ start, end, quote, spec, cleanSpec, absTarget, bundleDefaultAbs });
  }

  const bareRegex = new RegExp(
    BARE_IMPORT_META_URL_PATTERN.source,
    BARE_IMPORT_META_URL_PATTERN.flags,
  );
  for (const match of rawContent.matchAll(bareRegex)) {
    const start = match.index ?? -1;
    if (start < 0 || isInsideSpans(literalSpans, start)) continue;
    const pos = offsetToLineCol(lineStarts, start);
    const src = lookupSourceAt(sourceMap, pos.line, pos.col);
    if (!src) {
      const prefix = rawContent.slice(Math.max(0, start - 48), start);
      if (/\b__deno_internal_createRequire\(\s*$/.test(prefix)) {
        continue;
      }
    }
    const originPath = src ? resolveLocalSourcePath(resolvedBundleDir, src) : null;
    if (!originPath) {
      return {
        ok: false,
        skipReason: 'unverified import.meta.url usage in bundle output',
      };
    }
    if (dirname(originPath) !== resolvedBundleDir) {
      return {
        ok: false,
        skipReason: 'cross-directory dynamic import.meta.url usage in bundle output',
      };
    }
  }

  for (const targets of targetsBySpec.values()) {
    if (targets.size > 1) {
      return {
        ok: false,
        skipReason: 'ambiguous worker import.meta.url references in bundle output',
      };
    }
  }

  const replacements: Array<
    { readonly start: number; readonly end: number; readonly text: string }
  > = [];
  for (const site of callsites) {
    if (site.absTarget === site.bundleDefaultAbs) continue;
    if (!(await fileExists(site.absTarget))) {
      return {
        ok: false,
        skipReason: 'unverified relative import.meta.url target in bundle output',
      };
    }
    let rel = relative(resolvedBundleDir, site.absTarget).replaceAll('\\', '/');
    if (!rel.startsWith('.')) {
      rel = `./${rel}`;
    }
    const suffix = site.spec.slice(site.cleanSpec.length);
    replacements.push({
      start: site.start,
      end: site.end,
      text: `new URL(${site.quote}${rel}${suffix}${site.quote},import.meta.url)`,
    });
  }

  if (replacements.length === 0) {
    return { ok: true, content: rawContent, modified: false };
  }

  let updated = rawContent;
  for (let i = replacements.length - 1; i >= 0; i -= 1) {
    const rep = replacements[i];
    updated = `${updated.slice(0, rep.start)}${rep.text}${updated.slice(rep.end)}`;
  }
  return { ok: true, content: updated, modified: true };
}

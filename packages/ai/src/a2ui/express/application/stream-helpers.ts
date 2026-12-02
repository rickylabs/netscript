/**
 * Internal framing, fence-stripping, balance checking, and atomic store validation helpers
 * for {@link openA2uiStream}.
 *
 * @module
 */

import { type A2uiSurfaceStore, createA2uiSurfaceStore } from '../../application/surface-store.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { A2UI_PROTOCOL_VERSION, type A2uiCatalogDefinition } from '../../domain/types.ts';
import { ExpressValidationError } from '../domain/errors.ts';

/** Strip optional surrounding Markdown code fences or inline backticks from a block body. */
export function stripMarkdownFences(raw: string): string {
  let text = raw.trim();
  if (text.startsWith('```')) {
    const firstNl = text.indexOf('\n');
    text = firstNl === -1 ? '' : text.slice(firstNl + 1);
  }
  if (text.endsWith('```')) {
    text = text.slice(0, -3);
  }
  text = text.trim();
  if (text.startsWith('`') && text.endsWith('`') && text.length >= 2 && !text.includes('\n')) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

/** Remove a trailing Markdown code fence immediately before an `<a2ui>` open tag. */
export function stripTrailingFenceBeforeOpenTag(text: string): string {
  return text.replace(/(?:```[a-zA-Z0-9_-]*\s*|`)\s*$/, '');
}

/** Remove a leading Markdown code fence immediately after an `</a2ui>` close tag. */
export function stripLeadingFenceAfterCloseTag(text: string): string {
  return text.replace(/^\s*(?:```|`)/, '');
}

/** Compute the longest trailing prefix of `tag` present at the end of `buffer`. */
export function partialTagPrefixLength(buffer: string, tag: string): number {
  const maxLen = Math.min(buffer.length, tag.length - 1);
  for (let len = maxLen; len > 0; len--) {
    if (buffer.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}

/**
 * Verify that an unwrapped Express buffer has balanced delimiters and closed strings/comments
 * (honoring raw `r"..."` / `r"""..."""` non-escaping semantics per `Express.g4`).
 */
export function isBalancedExpressPrefix(text: string): boolean {
  let depth = 0;
  let inStr = false;
  let triple = false;
  let isRaw = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inStr) {
      if (isRaw) {
        if (triple && text.startsWith('"""', i)) {
          inStr = false;
          triple = false;
          isRaw = false;
          i += 2;
        } else if (!triple && ch === '"') {
          inStr = false;
          isRaw = false;
        }
      } else if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (triple && text.startsWith('"""', i)) {
        inStr = false;
        triple = false;
        i += 2;
      } else if (!triple && ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '#' || (ch === '/' && text[i + 1] === '/')) {
      const nl = text.indexOf('\n', i);
      if (nl === -1) return depth === 0;
      i = nl;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) return false;
      i = end + 1;
      continue;
    }
    if ((ch === 'r' || ch === 'R') && text[i + 1] === '"') {
      inStr = true;
      isRaw = true;
      if (text.startsWith('"""', i + 1)) {
        triple = true;
        i += 3;
      } else {
        triple = false;
        i += 1;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      isRaw = false;
      if (text.startsWith('"""', i)) {
        triple = true;
        i += 2;
      } else {
        triple = false;
      }
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
  }
  return !inStr && depth === 0;
}

/**
 * Validate a batch of compiled messages atomically against a cloned snapshot of `store`
 * before mutating the real store so mid-block rejections never leave partial state behind.
 */
export function validateAtomicStoreBatch(
  store: A2uiSurfaceStore,
  catalogs: readonly A2uiCatalogDefinition[],
  messages: readonly AgentToRendererMessage[],
): void {
  const clone = createA2uiSurfaceStore({ catalogs });
  for (const sid of store.listSurfaces()) {
    const s = store.getSurface(sid);
    if (!s) continue;
    clone.processMessage({
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: s.surfaceId,
        ...(s.catalogId !== undefined ? { catalogId: s.catalogId } : {}),
        sendDataModel: s.sendDataModel,
        components: [...s.components.values()],
        dataModel: s.dataModel,
        ...(s.metadata !== undefined ? { metadata: { extensions: s.metadata } } : {}),
      },
    });
  }
  for (const msg of messages) {
    const res = clone.processMessage(msg);
    if (!res.ok) {
      const firstErr = res.errors[0]?.error;
      throw new ExpressValidationError(
        firstErr?.message ?? 'A2UI surface store rejected compiled message.',
        { code: firstErr?.code ?? 'A2UI_SURFACE_REJECTED' },
      );
    }
  }
}

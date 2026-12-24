/**
 * Groups A2UI messages into the parts of an Express program.
 *
 * @module
 */

import type {
  AgentToRendererMessage,
  CallRendererFunctionMessage,
  CreateSurfaceMessage,
} from '../../domain/messages.ts';
import { isRecord } from '../../domain/schema/guards.ts';
import type { A2uiComponentNode } from '../../domain/types.ts';
import { unrepresentable } from './notation.ts';

/** A write into the data model. */
export interface DataWrite {
  /** Absolute JSON pointer. */
  readonly path: string;
  readonly value: unknown;
}

/** Messages about one surface that one `surface(…)` scope can express. */
export interface SurfaceBlock {
  readonly kind: 'surface';
  readonly surfaceId: string;
  /** Catalog of the surface, when the messages say it. */
  readonly catalogId?: string;
  readonly isCreate: boolean;
  readonly sendDataModel?: boolean;
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly components: A2uiComponentNode[];
  readonly data: DataWrite[];
}

/** One part of an Express program. */
export type DecompileBlock =
  | SurfaceBlock
  | { readonly kind: 'delete'; readonly surfaceId: string }
  | {
    readonly kind: 'call';
    readonly call: CallRendererFunctionMessage['callRendererFunction'];
  };

/** Key that a path can hold and that does not stand for a position in a list. */
const PATH_SEGMENT_RE = /^(?!\d+$)[A-Za-z0-9_]+$/;

/**
 * Splits a data model into one write per value.
 *
 * A map stays whole where a path cannot express its keys, or where it holds a `null`, because
 * writing `null` to a path deletes the value.
 */
function splitDataModel(value: unknown, path = ''): readonly DataWrite[] {
  const entries = isRecord(value) ? Object.entries(value) : [];
  const canSplit = entries.length > 0 &&
    entries.every(([key, entry]) => PATH_SEGMENT_RE.test(key) && entry !== null);
  return canSplit
    ? entries.flatMap(([key, entry]) => splitDataModel(entry, `${path}/${key}`))
    : [{ path: path || '/', value }];
}

function createBlock({ createSurface }: CreateSurfaceMessage): SurfaceBlock {
  const { surfaceId, catalogId, components, dataModel, sendDataModel, metadata } = createSurface;
  return {
    kind: 'surface',
    surfaceId,
    ...(catalogId !== undefined ? { catalogId } : {}),
    isCreate: true,
    ...(sendDataModel !== undefined ? { sendDataModel } : {}),
    ...(metadata?.extensions !== undefined ? { extensions: metadata.extensions } : {}),
    components: [...components ?? []],
    data: dataModel === undefined ? [] : [...splitDataModel(dataModel)],
  };
}

/**
 * Groups messages in their order.
 *
 * A change joins the scope before it when both are about the same surface. A scope writes its
 * components before its data and names a component once, so anything else opens a new scope.
 */
export function groupMessages(
  messages: readonly AgentToRendererMessage[],
): readonly DecompileBlock[] {
  const blocks: DecompileBlock[] = [];
  const catalogIds = new Map<string, string>();
  const scopeOf = (surfaceId: string, canJoin: (scope: SurfaceBlock) => boolean): SurfaceBlock => {
    const last = blocks.at(-1);
    if (last?.kind === 'surface' && last.surfaceId === surfaceId && canJoin(last)) return last;
    const catalogId = catalogIds.get(surfaceId);
    const scope: SurfaceBlock = {
      kind: 'surface',
      surfaceId,
      ...(catalogId !== undefined ? { catalogId } : {}),
      isCreate: false,
      components: [],
      data: [],
    };
    blocks.push(scope);
    return scope;
  };

  for (const message of messages) {
    if ('createSurface' in message) {
      const block = createBlock(message);
      if (block.catalogId !== undefined) catalogIds.set(block.surfaceId, block.catalogId);
      blocks.push(block);
    } else if ('updateComponents' in message) {
      const { surfaceId, components } = message.updateComponents;
      if (components.length === 0) continue;
      const ids = new Set(components.map(({ id }) => id));
      if (ids.size < components.length) {
        throw unrepresentable('An update that names a component twice');
      }
      const target = scopeOf(surfaceId, (scope) =>
        (scope.isCreate || scope.data.length === 0) &&
        !scope.components.some(({ id }) => ids.has(id)));
      for (const component of components) target.components.push(component);
    } else if ('updateDataModel' in message) {
      const { surfaceId, path = '/', value = null } = message.updateDataModel;
      const pointer = path.startsWith('/') ? path : `/${path}`;
      const { isCreate, data } = scopeOf(surfaceId, () => true);
      // A new surface takes the result only, and a write to the root replaces what came before.
      if (isCreate && pointer === '/' && isRecord(value)) {
        data.length = 0;
        for (const write of splitDataModel(value)) data.push(write);
      } else data.push({ path: pointer, value });
    } else if ('deleteSurface' in message) {
      const { surfaceId } = message.deleteSurface;
      catalogIds.delete(surfaceId);
      blocks.push({ kind: 'delete', surfaceId });
    } else if ('callRendererFunction' in message) {
      blocks.push({ kind: 'call', call: message.callRendererFunction });
    } else {
      throw unrepresentable('The answer of an agent function');
    }
  }
  return blocks;
}

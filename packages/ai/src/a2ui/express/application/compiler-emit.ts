/**
 * Reads `surface(…)` lines and builds the messages of a compiled program.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { writeToDataModel } from '../../domain/schema/data-model.ts';
import { isRecord } from '../../domain/schema/guards.ts';
import { A2UI_PROTOCOL_VERSION } from '../../domain/types.ts';
import type { ExpressCallArgNode, ExpressCallNode } from '../domain/ast.ts';
import type { CopyBudget } from '../domain/copy-budget.ts';
import { ExpressCatalogError, ExpressValidationError, ParseError } from '../domain/errors.ts';
import type { ExpressCatalogIndex } from './compiler-catalog.ts';
import { assertNotAssigned } from './compiler-context.ts';
import { type CompiledDataWrite, ExpressScope } from './compiler-scope.ts';
import type { SurfaceUnit } from '../domain/program-units.ts';

/** Arguments of a `surface(…)` line. */
export interface SurfaceHeader {
  readonly surfaceId: string;
  readonly catalogId?: string;
  readonly sendDataModel?: boolean;
  /** Whether the line says that the surface exists already. */
  readonly update: boolean;
  readonly extensions?: ExpressCallArgNode;
}

const POSITIONAL = ['surfaceId', 'catalogId', 'sendDataModel'] as const;
const NAMED: ReadonlySet<string> = new Set([...POSITIONAL, 'update', 'extensions']);

/** Reads a literal. The line comes before the variables of its scope, so it takes no names. */
function literalOf(arg: ExpressCallArgNode, name: string, type: 'string' | 'boolean'): unknown {
  const value = arg.value.kind === 'literal' ? arg.value.value : undefined;
  if (typeof value === type && value !== '') return value;
  throw new ExpressValidationError(
    `surface() needs a ${type === 'string' ? 'non-empty string' : 'boolean'} for "${name}".`,
    arg.span,
  );
}

/** Reads and checks the arguments of a `surface(…)` line. */
export function readSurfaceHeader(
  call: ExpressCallNode | undefined,
  index: ExpressCatalogIndex,
  defaultSurfaceId: string,
): SurfaceHeader {
  const args = new Map<string, ExpressCallArgNode>();
  let position = 0;
  for (const arg of call?.args ?? []) {
    const name = arg.name ?? POSITIONAL[position++];
    if (name === undefined || !NAMED.has(name)) {
      throw new ExpressValidationError(
        name === undefined
          ? `surface() takes at most ${POSITIONAL.length} positional arguments.`
          : `Unknown surface() argument "${name}".`,
        arg.span,
      );
    }
    if (arg.value.kind === 'variable' && arg.value.isSkipped) continue;
    assertNotAssigned(args, name, 'surface()', arg.span);
    args.set(name, arg);
  }
  const read = (name: string, type: 'string' | 'boolean') => {
    const arg = args.get(name);
    return arg && literalOf(arg, name, type);
  };
  const catalogId = read('catalogId', 'string') as string | undefined;
  if (catalogId !== undefined && !index.byId.has(catalogId)) {
    throw new ExpressCatalogError(
      'The "catalogId" of the surface names no active catalog.',
      args.get('catalogId')!.span,
    );
  }
  const sendDataModel = read('sendDataModel', 'boolean') as boolean | undefined;
  const update = read('update', 'boolean') === true;
  const extensions = args.get('extensions');
  const misplaced = extensions ?? args.get('sendDataModel');
  if (update && misplaced) {
    throw new ExpressValidationError(
      'surface(update=true) changes components and data only. Remove "extensions" and "sendDataModel".',
      { code: 'A2UI_EXPRESS_INVALID_UPDATE', ...misplaced.span },
    );
  }
  return {
    surfaceId: (read('surfaceId', 'string') as string | undefined) ?? defaultSurfaceId,
    ...(catalogId !== undefined ? { catalogId } : {}),
    ...(sendDataModel !== undefined ? { sendDataModel } : {}),
    ...(extensions ? { extensions } : {}),
    update,
  };
}

/** Folds the data statements of a new surface into its first data model. */
function buildDataModel(
  data: readonly CompiledDataWrite[],
): Readonly<Record<string, unknown>> | undefined {
  const owned = new WeakSet<object>();
  let dataModel: Readonly<Record<string, unknown>> | undefined;
  for (const { path, value, span } of data) {
    try {
      dataModel = writeToDataModel(dataModel ?? {}, path, value, owned);
    } catch (cause) {
      throw new ExpressValidationError(
        cause instanceof Error ? cause.message : 'Invalid data model write.',
        { code: 'A2UI_EXPRESS_INVALID_DATA_PATH', ...span },
      );
    }
  }
  return dataModel;
}

/** A surface scope with its header, ready for the statements that depend on it. */
export interface OpenScope {
  readonly header: SurfaceHeader;
  readonly scope: ExpressScope;
}

/** Reads the header of a unit and declares its names. */
export function openExpressScope(
  unit: SurfaceUnit,
  index: ExpressCatalogIndex,
  defaultSurfaceId: string,
  budget: CopyBudget,
): OpenScope {
  const header = readSurfaceHeader(unit.header, index, defaultSurfaceId);
  const scope = new ExpressScope(
    index,
    header.catalogId ?? index.defaultCatalogId,
    unit.assignments,
    { isUpdate: header.update, namesCatalog: header.catalogId !== undefined, budget },
  );
  return { header, scope };
}

/** Compiles the statements of a surface into the messages that create or change it. */
export function compileSurfaceUnit(
  unit: SurfaceUnit,
  { header, scope }: OpenScope,
  index: ExpressCatalogIndex,
): readonly AgentToRendererMessage[] {
  const { surfaceId, catalogId, sendDataModel, extensions, update } = header;
  const { components, data } = scope.compile();
  for (const { path, value, span } of data) {
    if (path === '/' && value !== null && (!isRecord(value) || isDynamic(value))) {
      throw new ExpressValidationError('The root of the data model must be a map.', {
        code: 'A2UI_EXPRESS_INVALID_DATA_PATH',
        ...span,
      });
    }
  }
  const version = A2UI_PROTOCOL_VERSION;
  // A surface needs `root`. A line with a setting creates one also before its components arrive.
  const isCreate = !update &&
    (!scope.isUpdate || catalogId !== undefined || sendDataModel !== undefined);
  if (isCreate) {
    const dataModel = buildDataModel(data);
    return [{
      version,
      createSurface: {
        surfaceId,
        catalogId: catalogId ?? index.defaultCatalogId,
        ...(components.length > 0 ? { components } : {}),
        ...(dataModel !== undefined ? { dataModel } : {}),
        ...(sendDataModel !== undefined ? { sendDataModel } : {}),
        ...(extensions
          ? { metadata: { extensions: scope.compileExtensions(extensions, 'the surface') } }
          : {}),
      },
    }];
  }
  if (extensions) {
    throw new ExpressValidationError('Only a new surface with a root component takes extensions.', {
      code: 'A2UI_EXPRESS_INVALID_UPDATE',
      ...extensions.span,
    });
  }
  if (components.length === 0 && data.length === 0) {
    if (unit.assignments.length > 0) return [];
    throw new ParseError('The surface has no components and no data.', {
      code: 'A2UI_EXPRESS_EMPTY_BLOCK',
      ...unit.span,
    });
  }
  return [
    ...(components.length > 0 ? [{ version, updateComponents: { surfaceId, components } }] : []),
    ...data.map(({ path, value }) => ({ version, updateDataModel: { surfaceId, path, value } })),
  ];
}

function isDynamic(value: Readonly<Record<string, unknown>>): boolean {
  return typeof value['@path'] === 'string' || typeof value['@call'] === 'string';
}

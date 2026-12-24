/**
 * Compiles the statements of one surface: its variables, components and data.
 *
 * @module
 */

import { checkDeclaredValue } from '../../application/catalog-values.ts';
import { isRecord } from '../../domain/schema/guards.ts';
import { type A2uiComponentNode, isValidUax31Identifier } from '../../domain/types.ts';
import { sizeOfData } from '../../inference/domain/size-budget.ts';
import type {
  ExpressAssignmentNode,
  ExpressCallArgNode,
  ExpressCallNode,
  ExpressExpressionNode,
  ExpressSpan,
  ExpressVariableNode,
} from '../domain/ast.ts';
import {
  ExpressForbiddenDatabindingError,
  ExpressIdCollisionError,
  ExpressValidationError,
} from '../domain/errors.ts';
import { isHelperCall } from '../domain/program-units.ts';
import {
  lowerCheckRule,
  lowerEventCall,
  lowerFunctionCall,
  lowerTemplateCall,
} from './compiler-calls.ts';
import {
  type ExpressCatalogIndex,
  resolveCatalogComponent,
  resolveCatalogFunction,
} from './compiler-catalog.ts';
import {
  assertSafeExpressDataPath,
  assertSafeExpressKey,
  assertSafeExpressReadPath,
  type ExpressBudget,
  fitValueToSlot,
  type InlineSlot,
  itemSlot,
  type LoweringContext,
  type PropertySchema,
  propertySlot,
  wireCatalogId,
} from './compiler-context.ts';
import { assignComponentArguments, type EnvelopeKey, readEnvelope } from './compiler-properties.ts';

/** A value that a `$path = …` statement writes. */
export interface CompiledDataWrite {
  /** Absolute JSON pointer. */
  readonly path: string;
  readonly value: unknown;
  readonly span: ExpressSpan;
}

/** What the statements of a surface compile to. */
export interface CompiledScope {
  readonly components: readonly A2uiComponentNode[];
  readonly data: readonly CompiledDataWrite[];
}

/** A name that stands for a component. */
interface ComponentSymbol {
  readonly kind: 'component';
  readonly call: ExpressCallNode;
  readonly id: string;
}

/** A name that stands for a value. Its first use evaluates it, so the order of lines is free. */
interface ValueSymbol {
  readonly kind: 'value';
  readonly expr: ExpressExpressionNode;
  state: 'new' | 'running' | 'done';
  value?: unknown;
  /** What a copy of the value costs. */
  size: number;
  /** Components inside the value. The first property that uses the value emits them. */
  components: Array<() => void>;
  /** Whether the value holds a component, also after that one is emitted. */
  holdsComponent: boolean;
}

/**
 * How deep the values and components of a program may build on each other.
 *
 * One statement nests at most 64 levels, and a surface holds data of at most 100. The rest is left
 * for variables that name other variables.
 */
const MAX_DEPTH = 256;

/** Symbols, components and data of one surface. */
export class ExpressScope {
  readonly #index: ExpressCatalogIndex;
  readonly #catalogId: string;
  readonly #assignments: readonly ExpressAssignmentNode[];
  readonly #symbols = new Map<string, ComponentSymbol | ValueSymbol>();
  readonly #usedIds = new Set<string>();
  readonly #components: A2uiComponentNode[] = [];
  readonly #context: LoweringContext;
  readonly #budget: ExpressBudget;
  /** Whether the surface exists already, so that a name may stand for one of its components. */
  readonly #isUpdate: boolean;
  #depth = 0;

  /** Declares every name of the scope before anything is evaluated. */
  constructor(
    index: ExpressCatalogIndex,
    catalogId: string,
    assignments: readonly ExpressAssignmentNode[],
    { isUpdate, namesCatalog, budget }: {
      readonly isUpdate: boolean;
      readonly namesCatalog: boolean;
      readonly budget: ExpressBudget;
    },
  ) {
    this.#index = index;
    this.#catalogId = catalogId;
    this.#assignments = assignments;
    this.#budget = budget;
    for (const assignment of assignments) this.#declare(assignment);
    const ids = [...this.#symbols.values()].map((symbol) =>
      symbol.kind === 'component' ? symbol.id : undefined
    );
    this.#isUpdate = isUpdate || !ids.includes('root');
    this.#context = {
      index,
      catalogId,
      // A scope without a root creates a surface when it names a catalog, and changes one otherwise.
      namesEveryCatalog: index.byId.size > 1 && (isUpdate || (this.#isUpdate && !namesCatalog)),
      budget,
      evaluate: (expr, slot) => this.evaluate(expr, slot),
    };
  }

  /** Whether the statements change a surface that exists already. */
  get isUpdate(): boolean {
    return this.#isUpdate;
  }

  /** The context that lowers a statement outside the assignments, such as a renderer call. */
  get context(): LoweringContext {
    return this.#context;
  }

  /** Compiles every statement in the order of the source. */
  compile(): CompiledScope {
    const data: CompiledDataWrite[] = [];
    for (const { targetKind, target, value, span } of this.#assignments) {
      if (targetKind === 'path') {
        data.push({
          path: assertSafeExpressDataPath(target, span),
          value: this.evaluate(value, null),
          span,
        });
        continue;
      }
      const symbol = this.#symbols.get(target)!;
      if (symbol.kind === 'component') this.#compileComponent(symbol.call, symbol.id);
      else this.#valueOf(target, symbol, span);
    }
    for (const symbol of this.#symbols.values()) {
      if (symbol.kind === 'value') this.#emitComponentsOf(symbol, symbol.expr.span);
    }
    return { components: this.#components, data };
  }

  /** Evaluates an expression. `null` as the slot means that no component may stand there. */
  evaluate(expr: ExpressExpressionNode, slot: InlineSlot | null): unknown {
    return this.#nest(expr.span, () => this.#evaluate(expr, slot));
  }

  /** Runs a step that can lead to further steps, up to a limit. */
  #nest<T>(span: ExpressSpan, step: () => T): T {
    if (this.#depth >= MAX_DEPTH) {
      throw new ExpressValidationError(
        `The variables of the block build on each other more than ${MAX_DEPTH} levels deep.`,
        { code: 'A2UI_EXPRESS_DEPTH_EXCEEDED', ...span },
      );
    }
    this.#depth++;
    try {
      return step();
    } finally {
      this.#depth--;
    }
  }

  #evaluate(expr: ExpressExpressionNode, slot: InlineSlot | null): unknown {
    switch (expr.kind) {
      case 'literal':
        return expr.value;
      case 'path':
        return { '@path': assertSafeExpressReadPath(expr.path, expr.span) };
      case 'variable':
        return this.#evaluateVariable(expr, slot);
      case 'array':
        return expr.elements.map((element, position) =>
          this.evaluate(element, itemSlot(slot, position))
        );
      case 'map': {
        const entries: Record<string, unknown> = {};
        for (const { key, value, span } of expr.entries) {
          assertSafeExpressKey(key, 'map literal', span);
          entries[key] = this.evaluate(value, propertySlot(slot, key));
        }
        return entries;
      }
      case 'check':
        throw new ExpressValidationError(
          `Validation check "?${expr.name}" is only valid on a checkable component.`,
          { code: 'A2UI_EXPRESS_INVALID_CHECK_TARGET', ...expr.span },
        );
      case 'call':
        return this.#evaluateCall(expr, slot);
    }
  }

  #isComponentCall(call: ExpressCallNode): boolean {
    return !call.isSystem &&
      resolveCatalogComponent(this.#index, this.#catalogId, call.callee) !== undefined;
  }

  #declare({ targetKind, target, value, span }: ExpressAssignmentNode): void {
    if (targetKind === 'path') return;
    assertSafeExpressKey(target, 'variable assignment', span);
    if (this.#symbols.has(target)) throw new ExpressIdCollisionError(target, span);
    if (value.kind === 'call' && this.#isComponentCall(value)) {
      const id = this.#explicitId(value) ?? target;
      this.#reserveId(id, value.span);
      this.#symbols.set(target, { kind: 'component', call: value, id });
      return;
    }
    if (
      value.kind === 'call' && !value.isSystem &&
      !isHelperCall(value, 'Event', 'Template', '_template') &&
      !resolveCatalogFunction(this.#index, this.#catalogId, value.callee)
    ) {
      throw new ExpressValidationError(`Unknown component or function "${value.callee}".`, {
        code: 'A2UI_EXPRESS_UNKNOWN_COMPONENT',
        ...value.span,
      });
    }
    this.#symbols.set(target, {
      kind: 'value',
      expr: value,
      state: 'new',
      size: 0,
      components: [],
      holdsComponent: false,
    });
  }

  /** Reads `id="…"`, which a component takes when its ID is no valid variable name. */
  #explicitId(call: ExpressCallNode): string | undefined {
    const entry = resolveCatalogComponent(this.#index, this.#catalogId, call.callee);
    const arg = readEnvelope(call, entry?.schema).envelope.get('id');
    if (!arg) return undefined;
    if (arg.value.kind === 'literal' && typeof arg.value.value === 'string') return arg.value.value;
    throw new ExpressValidationError('The "id" of a component must be a string.', arg.span);
  }

  #reserveId(id: string, span: ExpressSpan): void {
    // The ID of a component without a name starts with the ID around it, which may be long.
    this.#budget.write(id.length, span);
    if (!isValidUax31Identifier(id)) {
      throw new ExpressValidationError('The "id" of a component is not a valid UAX 31 name.', {
        code: 'A2UI_EXPRESS_INVALID_ID',
        ...span,
      });
    }
    if (this.#usedIds.has(id)) throw new ExpressIdCollisionError(id, span);
    this.#usedIds.add(id);
  }

  #evaluateVariable(expr: ExpressVariableNode, slot: InlineSlot | null): unknown {
    const { name, isSkipped, span } = expr;
    if (isSkipped) {
      throw new ExpressValidationError('Skipped sentinel "_" is only valid in call arguments.', {
        code: 'A2UI_EXPRESS_INVALID_SKIP',
        ...span,
      });
    }
    const symbol = this.#symbols.get(name);
    if (symbol?.kind === 'component') {
      this.#budget.copy(symbol.id.length, span);
      return symbol.id;
    }
    if (symbol?.kind === 'value') {
      const value = this.#valueOf(name, symbol, span);
      if (symbol.holdsComponent) {
        if (slot === null) throw this.#misplacedComponent(`The value "${name}"`, span);
        slot.deferred.push(() => this.#emitComponentsOf(symbol, span));
      }
      this.#budget.copy(symbol.size, span);
      return structuredClone(value);
    }
    if (this.#isUpdate && slot?.schema?.kind === 'child') return name;
    throw new ExpressValidationError(`Undefined variable "${name}".`, {
      code: 'A2UI_EXPRESS_UNDEFINED_VAR',
      ...span,
    });
  }

  #valueOf(name: string, symbol: ValueSymbol, span: ExpressSpan): unknown {
    if (symbol.state === 'running') {
      throw new ExpressValidationError(`Cyclic variable reference "${name}".`, {
        code: 'A2UI_EXPRESS_CYCLIC_VAR',
        ...span,
      });
    }
    if (symbol.state === 'new') {
      symbol.state = 'running';
      symbol.value = this.evaluate(symbol.expr, { inlineId: name, deferred: symbol.components });
      symbol.size = sizeOfData(symbol.value);
      symbol.holdsComponent = symbol.components.length > 0;
      symbol.state = 'done';
    }
    return symbol.value;
  }

  /** Emits the components of a value. A value that names another one leads to the next step. */
  #emitComponentsOf(symbol: ValueSymbol, span: ExpressSpan): void {
    this.#nest(span, () => {
      for (const emit of symbol.components.splice(0)) emit();
    });
  }

  #misplacedComponent(subject: string, span: ExpressSpan): ExpressValidationError {
    return new ExpressValidationError(
      `${subject} holds a component and cannot appear outside a component property.`,
      { code: 'A2UI_EXPRESS_MISPLACED_COMPONENT', ...span },
    );
  }

  #evaluateCall(call: ExpressCallNode, slot: InlineSlot | null): unknown {
    if (isHelperCall(call, 'Event')) return lowerEventCall(call, this.#context);
    if (isHelperCall(call, 'Template', '_template')) {
      return lowerTemplateCall(call, slot, this.#context);
    }
    if (!this.#isComponentCall(call)) return lowerFunctionCall(call, this.#context).call;
    if (slot === null) throw this.#misplacedComponent(`"${call.callee}"`, call.span);
    const id = this.#explicitId(call) ?? slot.inlineId;
    if (this.#symbols.has(id)) throw new ExpressIdCollisionError(id, call.span);
    this.#reserveId(id, call.span);
    slot.deferred.push(() => this.#compileComponent(call, id));
    return id;
  }

  #compileComponent(call: ExpressCallNode, id: string): void {
    this.#nest(call.span, () => this.#emitComponent(call, id));
  }

  #emitComponent(call: ExpressCallNode, id: string): void {
    const catalogArg = readEnvelope(call).envelope.get('catalogId');
    const named = catalogArg && this.#stringOf(catalogArg, 'catalogId');
    const entry = resolveCatalogComponent(this.#index, this.#catalogId, call.callee, named);
    if (!entry) {
      throw new ExpressValidationError(`Unknown component "${call.callee}".`, {
        code: 'A2UI_EXPRESS_UNKNOWN_COMPONENT',
        ...call.span,
      });
    }
    const { schema, catalogId } = entry;
    const { envelope, properties, checks } = assignComponentArguments(call, schema);
    const deferred: Array<() => void> = [];
    const wireCatalog = wireCatalogId(this.#context, catalogId);
    const node: Record<string, unknown> = {
      id,
      component: call.callee,
      ...(wireCatalog !== undefined ? { '@catalogId': wireCatalog } : {}),
      ...this.#compileEnvelope(call, envelope),
    };
    for (const [name, arg] of properties) {
      node[name] = this.#compileProperty(call, name, arg, schema.properties?.[name], {
        inlineId: `${id}_${name}`,
        schema: schema.properties?.[name],
        deferred,
      });
    }
    if (checks.length > 0) {
      if (schema.checkable !== true && schema.properties?.checks === undefined) {
        throw new ExpressValidationError(
          `Component "${call.callee}" does not support validation checks.`,
          { code: 'A2UI_EXPRESS_INVALID_CHECK_TARGET', ...checks[0]!.span },
        );
      }
      node['@checks'] = checks.map((check) => lowerCheckRule(check, node.value, this.#context));
    }
    for (const name of schema.requiredProps ?? []) {
      if (!Object.hasOwn(node, name) || node[name] === undefined) {
        throw new ExpressValidationError(
          `Component "${call.callee}" (${id}) is missing required property "${name}".`,
          { code: 'A2UI_EXPRESS_MISSING_REQUIRED_PROP', ...call.span },
        );
      }
    }
    this.#components.push(node as A2uiComponentNode);
    for (const emit of deferred) emit();
  }

  #stringOf(arg: ExpressCallArgNode, name: string): string {
    const value = this.evaluate(arg.value, null);
    if (typeof value === 'string' && value.length > 0) return value;
    throw new ExpressValidationError(`"${name}" must be a non-empty string.`, arg.span);
  }

  #compileEnvelope(
    call: ExpressCallNode,
    envelope: ReadonlyMap<EnvelopeKey, ExpressCallArgNode>,
  ): Readonly<Record<string, unknown>> {
    const extensions = envelope.get('extensions');
    const accessibility = envelope.get('accessibility');
    const node: Record<string, unknown> = {};
    if (extensions) {
      const owner = `component "${call.callee}"`;
      node['@metadata'] = { extensions: this.compileExtensions(extensions, owner) };
    }
    if (accessibility) {
      const value = this.evaluate(accessibility.value, null);
      if (!isRecord(value)) {
        throw new ExpressValidationError('"accessibility" must be a map.', accessibility.span);
      }
      node['@accessibility'] = value;
    }
    return node;
  }

  /** Compiles `extensions={…}`, which carries data for the host and is never evaluated. */
  compileExtensions(arg: ExpressCallArgNode, owner: string): Readonly<Record<string, unknown>> {
    this.#assertPlainData(arg.value, owner);
    const value = this.evaluate(arg.value, null);
    if (isRecord(value)) return value;
    throw new ExpressValidationError(`The extensions of ${owner} must be a map.`, arg.span);
  }

  #assertPlainData(expr: ExpressExpressionNode, owner: string, seen = new Set<string>()): void {
    this.#nest(expr.span, () => this.#checkPlainData(expr, owner, seen));
  }

  #checkPlainData(expr: ExpressExpressionNode, owner: string, seen: Set<string>): void {
    if (expr.kind === 'array') {
      for (const element of expr.elements) this.#assertPlainData(element, owner, seen);
    } else if (expr.kind === 'map') {
      for (const { value } of expr.entries) this.#assertPlainData(value, owner, seen);
    } else if (expr.kind === 'variable') {
      const symbol = this.#symbols.get(expr.name);
      if (symbol?.kind === 'component') return this.#assertPlainData(symbol.call, owner, seen);
      if (symbol?.kind !== 'value' || seen.has(expr.name)) return;
      this.#assertPlainData(symbol.expr, owner, seen.add(expr.name));
    } else if (expr.kind !== 'literal') {
      throw new ExpressValidationError(`The extensions of ${owner} can hold only data.`, {
        code: 'A2UI_EXPRESS_INVALID_EXTENSIONS',
        ...expr.span,
      });
    }
  }

  #compileProperty(
    call: ExpressCallNode,
    name: string,
    arg: ExpressCallArgNode,
    schema: PropertySchema | undefined,
    slot: InlineSlot,
  ): unknown {
    const value = fitValueToSlot(this.evaluate(arg.value, slot), schema);
    if (!schema) return value;
    const scope = { lookup: this.#index.lookup, catalogId: this.#catalogId };
    const found = checkDeclaredValue(
      value,
      schema,
      scope,
      `Property "${name}" of "${call.callee}"`,
    );
    if (!found) return value;
    if (found.code === 'A2UI_FORBIDDEN_BINDING') {
      throw new ExpressForbiddenDatabindingError(call.callee, name, arg.span);
    }
    throw new ExpressValidationError(found.message, { code: found.code, ...arg.span });
  }
}

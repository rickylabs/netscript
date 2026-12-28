/**
 * Splits an Express program into surface scopes, surface deletions and renderer calls.
 *
 * @module
 */

import type {
  ExpressAssignmentNode,
  ExpressCallNode,
  ExpressProgramNode,
  ExpressSpan,
} from './ast.ts';
import { ExpressValidationError } from './errors.ts';

/** Tells whether a call names one of the reserved helpers, such as `Event`. */
export function isHelperCall(call: ExpressCallNode, ...names: readonly string[]): boolean {
  return !call.isSystem && names.includes(call.callee);
}

/** The statements that belong to one `surface(…)` line, or to a program without one. */
export interface SurfaceUnit {
  readonly kind: 'surface';
  /** The `surface(…)` line. */
  header?: ExpressCallNode;
  /** Components, variables and data of the surface. */
  readonly assignments: ExpressAssignmentNode[];
  readonly span: ExpressSpan;
}

/** A statement that stands for a message of its own. It may use the variables of its scope. */
export interface CallUnit {
  readonly kind: 'delete' | 'call';
  readonly call: ExpressCallNode;
  readonly scope: SurfaceUnit;
}

/** One part of a program that compiles on its own. */
export type ExpressUnit = SurfaceUnit | CallUnit;

/**
 * Splits a program in the order of its statements.
 *
 * The first `surface(…)` line also names the statements before it, because models write the line in
 * either place. Every later line opens a scope with its own variables and component IDs.
 */
export function splitExpressUnits(program: ExpressProgramNode): readonly ExpressUnit[] {
  const units: ExpressUnit[] = [];
  const newScope = (span: ExpressSpan): SurfaceUnit => ({ kind: 'surface', assignments: [], span });
  let scope: SurfaceUnit | undefined;
  /** Gives the scope its place among the units: the place of its first own statement. */
  const enterScope = (current: SurfaceUnit): SurfaceUnit => {
    if (current.header === undefined && current.assignments.length === 0) units.push(current);
    return current;
  };

  for (const statement of program.statements) {
    if (statement.kind === 'assignment') {
      scope = enterScope(scope ?? newScope(statement.span));
      scope.assignments.push(statement);
      continue;
    }
    const { expression, span } = statement;
    if (expression.kind !== 'call' || expression.isSystem) {
      throw new ExpressValidationError(
        'A statement must be an assignment, surface(), deleteSurface() or a call of a catalog function.',
        span,
      );
    }
    if (isHelperCall(expression, 'surface')) {
      scope = enterScope(scope === undefined || scope.header ? newScope(span) : scope);
      scope.header = expression;
      continue;
    }
    scope ??= newScope(span);
    units.push({
      kind: isHelperCall(expression, 'deleteSurface') ? 'delete' : 'call',
      call: expression,
      scope,
    });
  }
  return units;
}

/**
 * AST node types and operator binding-power tables for the pure-TS JMESPath parser.
 *
 * @module
 */

import type { JmesTokenKind } from './jmespath-lexer.ts';

/** Comparison operator kinds in JMESPath. */
export type JmesComparatorOp = '==' | '!=' | '<' | '<=' | '>' | '>=';

/** JMESPath Pratt binding powers. */
export const JMES_BP: Readonly<Partial<Record<JmesTokenKind, number>>> = {
  pipe: 1,
  or: 2,
  and: 3,
  eq: 5,
  ne: 5,
  lt: 5,
  lte: 5,
  gt: 5,
  gte: 5,
  flatten: 9,
  star: 20,
  filter: 21,
  dot: 40,
  not: 45,
  lbracket: 55,
  lparen: 60,
};

/** Comparator token-to-operator mapping. */
export const JMES_COMP_OPS: Readonly<Partial<Record<JmesTokenKind, JmesComparatorOp>>> = {
  eq: '==',
  ne: '!=',
  lt: '<',
  lte: '<=',
  gt: '>',
  gte: '>=',
};

/** JMESPath AST node union. */
export type JmesAstNode =
  | { readonly type: 'field'; readonly name: string }
  | { readonly type: 'current' }
  | { readonly type: 'literal'; readonly value: unknown }
  | { readonly type: 'expref'; readonly child: JmesAstNode }
  | { readonly type: 'subexpression'; readonly left: JmesAstNode; readonly right: JmesAstNode }
  | { readonly type: 'index-expression'; readonly left: JmesAstNode; readonly right: JmesAstNode }
  | { readonly type: 'index'; readonly index: number }
  | {
    readonly type: 'slice';
    readonly start: number | null;
    readonly stop: number | null;
    readonly step: number | null;
  }
  | { readonly type: 'projection'; readonly left: JmesAstNode; readonly right: JmesAstNode }
  | { readonly type: 'value-projection'; readonly left: JmesAstNode; readonly right: JmesAstNode }
  | { readonly type: 'flatten'; readonly child: JmesAstNode }
  | {
    readonly type: 'filter-projection';
    readonly left: JmesAstNode;
    readonly right: JmesAstNode;
    readonly condition: JmesAstNode;
  }
  | { readonly type: 'pipe'; readonly left: JmesAstNode; readonly right: JmesAstNode }
  | { readonly type: 'or'; readonly left: JmesAstNode; readonly right: JmesAstNode }
  | { readonly type: 'and'; readonly left: JmesAstNode; readonly right: JmesAstNode }
  | { readonly type: 'not'; readonly child: JmesAstNode }
  | {
    readonly type: 'comparator';
    readonly op: JmesComparatorOp;
    readonly left: JmesAstNode;
    readonly right: JmesAstNode;
  }
  | { readonly type: 'multiselect-list'; readonly elements: readonly JmesAstNode[] }
  | {
    readonly type: 'multiselect-hash';
    readonly entries: readonly { readonly key: string; readonly value: JmesAstNode }[];
  }
  | { readonly type: 'function'; readonly name: string; readonly args: readonly JmesAstNode[] }
  | { readonly type: 'identity' };

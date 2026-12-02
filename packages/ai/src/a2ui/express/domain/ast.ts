/**
 * Typed AST nodes produced by the zero-dependency `Express.g4` recursive-descent parser.
 *
 * @module
 */

/** 1-based source location span in an Express document. */
export interface ExpressSpan {
  /** 1-based line number of the first character. */
  readonly line: number;
  /** 1-based column number of the first character. */
  readonly column: number;
}

/** Root program node containing zero or more top-level statements. */
export interface ExpressProgramNode {
  /** AST discriminant. */
  readonly kind: 'program';
  /** Ordered top-level statements. */
  readonly statements: readonly ExpressStatementNode[];
}

/** Top-level statement: variable/path assignment or standalone expression. */
export type ExpressStatementNode = ExpressAssignmentNode | ExpressExpressionStatementNode;

/** Assignment target (`identifier` or `$path`) bound to an expression. */
export interface ExpressAssignmentNode {
  /** AST discriminant. */
  readonly kind: 'assignment';
  /** Target kind (`'identifier'` or `'path'`). */
  readonly targetKind: 'identifier' | 'path';
  /** Identifier name or normalized path string (without leading `$`). */
  readonly target: string;
  /** Assigned expression. */
  readonly value: ExpressExpressionNode;
  /** Source location. */
  readonly span: ExpressSpan;
}

/** Standalone expression statement (e.g. `surface(...)`, `deleteSurface(...)`, or renderer call). */
export interface ExpressExpressionStatementNode {
  /** AST discriminant. */
  readonly kind: 'expression-statement';
  /** Contained expression. */
  readonly expression: ExpressExpressionNode;
  /** Source location. */
  readonly span: ExpressSpan;
}

/** Array literal expression (`[expr, ...]`). */
export interface ExpressArrayNode {
  /** AST discriminant. */
  readonly kind: 'array';
  /** Ordered array element expressions. */
  readonly elements: readonly ExpressExpressionNode[];
  /** Source location. */
  readonly span: ExpressSpan;
}

/** Single key-value entry inside a map literal. */
export interface ExpressMapEntryNode {
  /** Unescaped key name. */
  readonly key: string;
  /** Entry value expression. */
  readonly value: ExpressExpressionNode;
  /** Source location. */
  readonly span: ExpressSpan;
}

/** Map literal expression (`{ key: expr, ... }`). */
export interface ExpressMapNode {
  /** AST discriminant. */
  readonly kind: 'map';
  /** Ordered map entries. */
  readonly entries: readonly ExpressMapEntryNode[];
  /** Source location. */
  readonly span: ExpressSpan;
}

/** Dynamic data binding path expression (`$/user/id` or `$title`). */
export interface ExpressPathNode {
  /** AST discriminant. */
  readonly kind: 'path';
  /** Path string with leading `$` removed (e.g. `'/user/id'` or `'title'`). */
  readonly path: string;
  /** Source location. */
  readonly span: ExpressSpan;
}

/** Validation check rule expression (`?required` or `?length(min=3)`). */
export interface ExpressCheckNode {
  /** AST discriminant. */
  readonly kind: 'check';
  /** Check function identifier with leading `?` removed. */
  readonly name: string;
  /** Optional arguments supplied to the check rule. */
  readonly args: readonly ExpressCallArgNode[];
  /** Source location. */
  readonly span: ExpressSpan;
}

/** Positional or named argument passed to a call or check node. */
export interface ExpressCallArgNode {
  /** Argument name when written `name = expr`, or `undefined` when positional. */
  readonly name?: string;
  /** Argument value expression. */
  readonly value: ExpressExpressionNode;
  /** Source location. */
  readonly span: ExpressSpan;
}

/** Component, catalog function, macro, or `@system` function call expression. */
export interface ExpressCallNode {
  /** AST discriminant. */
  readonly kind: 'call';
  /** Callee name (includes leading `@` for system functions). */
  readonly callee: string;
  /** `true` when callee is a protocol `@system` identifier. */
  readonly isSystem: boolean;
  /** Ordered positional and named call arguments. */
  readonly args: readonly ExpressCallArgNode[];
  /** Source location. */
  readonly span: ExpressSpan;
}

/** Variable reference or skipped positional sentinel (`_`). */
export interface ExpressVariableNode {
  /** AST discriminant. */
  readonly kind: 'variable';
  /** Identifier name or `'_'`. */
  readonly name: string;
  /** `true` when this node is the `_` skipped-argument sentinel. */
  readonly isSkipped: boolean;
  /** Source location. */
  readonly span: ExpressSpan;
}

/** Primitive literal value (`string`, `number`, `boolean`, or `null`). */
export interface ExpressLiteralNode {
  /** AST discriminant. */
  readonly kind: 'literal';
  /** Decoded runtime primitive value. */
  readonly value: string | number | boolean | null;
  /** Original numeric source text when parsed from a number token. */
  readonly raw?: string;
  /** Source location. */
  readonly span: ExpressSpan;
}

/** Union of all Express expression AST nodes. */
export type ExpressExpressionNode =
  | ExpressArrayNode
  | ExpressMapNode
  | ExpressPathNode
  | ExpressCheckNode
  | ExpressCallNode
  | ExpressVariableNode
  | ExpressLiteralNode;

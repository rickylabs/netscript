/**
 * Pratt / precedence-climbing parser for the official JMESPath specification.
 *
 * Enforces a hard AST nesting depth cap (`64`) to prevent stack exhaustion on untrusted queries.
 *
 * @module
 */

import {
  JMES_BP as BP,
  JMES_COMP_OPS as COMP_OPS,
  type JmesAstNode,
  type JmesComparatorOp,
} from './jmespath-ast.ts';
import {
  JmespathError,
  type JmesToken,
  type JmesTokenKind,
  tokenizeJmespath,
} from './jmespath-lexer.ts';

export type { JmesAstNode, JmesComparatorOp };

const MAX_AST_DEPTH = 64;
const PROJECTION_STOP = 10;

/** Parse a JMESPath expression string into a bounded {@link JmesAstNode}. */
export function parseJmespath(source: string): JmesAstNode {
  const tokens = tokenizeJmespath(source);
  let pos = 0;
  let depth = 0;

  const peek = (offset = 0): JmesToken => tokens[pos + offset] ?? tokens[tokens.length - 1]!;
  const next = (): JmesToken => tokens[pos++] ?? tokens[tokens.length - 1]!;
  const expect = (kind: JmesTokenKind): JmesToken => {
    const tok = next();
    if (tok.kind !== kind) {
      throw new JmespathError(`Expected "${kind}" but found "${tok.kind}" at offset ${tok.pos}.`);
    }
    return tok;
  };

  const parseExpression = (rbp: number): JmesAstNode => {
    if (++depth > MAX_AST_DEPTH) {
      throw new JmespathError(`JMESPath expression exceeds max nesting depth (${MAX_AST_DEPTH}).`);
    }
    try {
      let left = nud(next());
      while (rbp < (BP[peek().kind] ?? 0)) left = led(next(), left);
      return left;
    } finally {
      depth--;
    }
  };

  const parseProjectionRhs = (rbp: number): JmesAstNode => {
    const k = peek().kind;
    let right: JmesAstNode;
    if (k === 'dot') {
      next();
      right = parseDotRhs();
    } else if (k === 'lbracket' || k === 'filter') return parseExpression(rbp);
    else if ((BP[k] ?? 0) < PROJECTION_STOP) return { type: 'identity' };
    else {throw new JmespathError(
        `Unexpected token "${k}" after projection at offset ${peek().pos}.`,
      );}
    while (rbp < (BP[peek().kind] ?? 0)) right = led(next(), right);
    return right;
  };

  const parseDotRhs = (): JmesAstNode => {
    const tok = peek();
    if (tok.kind === 'ident' || tok.kind === 'quoted-ident') {
      next();
      if (tok.kind === 'ident' && peek().kind === 'lparen') {
        throw new JmespathError(
          `Function call not allowed directly after "." at offset ${tok.pos}.`,
        );
      }
      return { type: 'field', name: tok.value as string };
    }
    if (tok.kind === 'star') {
      next();
      return {
        type: 'value-projection',
        left: { type: 'identity' },
        right: parseProjectionRhs(20),
      };
    }
    if (tok.kind === 'lbracket') {
      next();
      return parseMultiSelectList();
    }
    if (tok.kind === 'lbrace') {
      next();
      return parseMultiSelectHash();
    }
    if (tok.kind === 'filter') {
      next();
      return parseFilterProjection({ type: 'identity' });
    }
    throw new JmespathError(`Unexpected token "${tok.kind}" after "." at offset ${tok.pos}.`);
  };

  const parseMultiSelectList = (): JmesAstNode => {
    const elements: JmesAstNode[] = [];
    if (peek().kind === 'rbracket') {
      throw new JmespathError('Empty multi-select list is not valid JMESPath.');
    }
    elements.push(parseExpression(0));
    while (peek().kind === 'comma') {
      next();
      elements.push(parseExpression(0));
    }
    expect('rbracket');
    return { type: 'multiselect-list', elements };
  };

  const parseMultiSelectHash = (): JmesAstNode => {
    const entries: Array<{ readonly key: string; readonly value: JmesAstNode }> = [];
    if (peek().kind === 'rbrace') {
      throw new JmespathError('Empty multi-select hash is not valid JMESPath.');
    }
    while (true) {
      const keyTok = next();
      if (keyTok.kind !== 'ident' && keyTok.kind !== 'quoted-ident') {
        throw new JmespathError(`Expected hash key identifier at offset ${keyTok.pos}.`);
      }
      expect('colon');
      const value = parseExpression(0);
      entries.push({ key: keyTok.value as string, value });
      if (peek().kind !== 'comma') break;
      next();
    }
    expect('rbrace');
    return { type: 'multiselect-hash', entries };
  };

  const parseSlice = (firstNum: number | null): JmesAstNode => {
    const parts: Array<number | null> = [firstNum];
    while (peek().kind === 'colon') {
      next();
      if (peek().kind === 'number') parts.push(next().value as number);
      else parts.push(null);
    }
    expect('rbracket');
    if (parts.length > 3) throw new JmespathError('Slice expression accepts at most 3 components.');
    const [start = null, stop = null, step = null] = parts;
    if (step === 0) throw new JmespathError('Slice step cannot be 0.', 'value');
    return { type: 'slice', start, stop, step };
  };

  const parseIndexOrSlice = (): JmesAstNode => {
    if (peek().kind === 'star' && peek(1).kind === 'rbracket') {
      next();
      next();
      return { type: 'projection', left: { type: 'identity' }, right: parseProjectionRhs(20) };
    }
    if (peek().kind === 'colon') return parseSlice(null);
    if (peek().kind === 'number') {
      const n = next().value as number;
      if (peek().kind === 'colon') return parseSlice(n);
      expect('rbracket');
      return { type: 'index', index: n };
    }
    throw new JmespathError(`Invalid bracket expression at offset ${peek().pos}.`);
  };

  const parseFilterProjection = (left: JmesAstNode): JmesAstNode => {
    const condition = parseExpression(0);
    expect('rbracket');
    const right = parseProjectionRhs(21);
    return { type: 'filter-projection', left, right, condition };
  };

  const parseFunctionCall = (name: string): JmesAstNode => {
    expect('lparen');
    const args: JmesAstNode[] = [];
    if (peek().kind !== 'rparen') {
      args.push(parseExpression(0));
      while (peek().kind === 'comma') {
        next();
        args.push(parseExpression(0));
      }
    }
    expect('rparen');
    return { type: 'function', name, args };
  };

  const nud = (tok: JmesToken): JmesAstNode => {
    switch (tok.kind) {
      case 'ident':
        return peek().kind === 'lparen'
          ? parseFunctionCall(tok.value as string)
          : { type: 'field', name: tok.value as string };
      case 'quoted-ident':
        return { type: 'field', name: tok.value as string };
      case 'raw-string':
      case 'literal':
        return { type: 'literal', value: tok.value };
      case 'at':
        return { type: 'current' };
      case 'amp':
        return { type: 'expref', child: parseExpression(2) };
      case 'not':
        return { type: 'not', child: parseExpression(45) };
      case 'star':
        return {
          type: 'value-projection',
          left: { type: 'identity' },
          right: parseProjectionRhs(20),
        };
      case 'flatten':
        return {
          type: 'projection',
          left: { type: 'flatten', child: { type: 'identity' } },
          right: parseProjectionRhs(9),
        };
      case 'filter':
        return parseFilterProjection({ type: 'identity' });
      case 'lbrace':
        return parseMultiSelectHash();
      case 'lparen': {
        const inner = parseExpression(0);
        expect('rparen');
        return inner;
      }
      case 'lbracket': {
        if (
          peek().kind === 'star' && peek(1).kind === 'rbracket' ||
          peek().kind === 'colon' ||
          (peek().kind === 'number' && (peek(1).kind === 'rbracket' || peek(1).kind === 'colon'))
        ) {
          const bracket = parseIndexOrSlice();
          if (bracket.type === 'slice') {
            return { type: 'projection', left: bracket, right: parseProjectionRhs(20) };
          }
          return bracket;
        }
        return parseMultiSelectList();
      }
      default:
        throw new JmespathError(`Unexpected token "${tok.kind}" at offset ${tok.pos}.`);
    }
  };

  const led = (tok: JmesToken, left: JmesAstNode): JmesAstNode => {
    switch (tok.kind) {
      case 'dot':
        return { type: 'subexpression', left, right: parseDotRhs() };
      case 'pipe':
        return { type: 'pipe', left, right: parseExpression(1) };
      case 'or':
        return { type: 'or', left, right: parseExpression(2) };
      case 'and':
        return { type: 'and', left, right: parseExpression(3) };
      case 'flatten':
        return {
          type: 'projection',
          left: { type: 'flatten', child: left },
          right: parseProjectionRhs(9),
        };
      case 'filter':
        return parseFilterProjection(left);
      case 'lbracket': {
        if (peek().kind === 'star' && peek(1).kind === 'rbracket') {
          next();
          next();
          return { type: 'projection', left, right: parseProjectionRhs(20) };
        }
        const rhs = parseIndexOrSlice();
        if (rhs.type === 'slice') {
          return {
            type: 'projection',
            left: { type: 'index-expression', left, right: rhs },
            right: parseProjectionRhs(20),
          };
        }
        return { type: 'index-expression', left, right: rhs };
      }
      default: {
        const op = COMP_OPS[tok.kind];
        if (op) return { type: 'comparator', op, left, right: parseExpression(5) };
        throw new JmespathError(`Unexpected infix token "${tok.kind}" at offset ${tok.pos}.`);
      }
    }
  };

  const ast = parseExpression(0);
  if (peek().kind !== 'eof') {
    throw new JmespathError(
      `Unexpected trailing token "${peek().kind}" at offset ${peek().pos}.`,
    );
  }
  return ast;
}

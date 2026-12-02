/**
 * Zero-dependency recursive-descent parser strictly implementing `Express.g4`.
 *
 * @module
 */

import type {
  ExpressCallArgNode,
  ExpressExpressionNode,
  ExpressMapEntryNode,
  ExpressProgramNode,
  ExpressSpan,
  ExpressStatementNode,
} from './ast.ts';
import { ParseError } from './errors.ts';
import { type ExpressToken, type ExpressTokenKind, tokenizeExpress } from './lexer.ts';

const MAX_AST_DEPTH = 64;

function syntaxError(
  message: string,
  tok: ExpressToken,
  code = 'A2UI_EXPRESS_SYNTAX_ERROR',
): never {
  throw new ParseError(message, { code, line: tok.line, column: tok.column });
}

/** Parse an A2UI Express program into a typed {@link ExpressProgramNode} AST. */
export function parseExpressProgram(source: string): ExpressProgramNode {
  const tokens = tokenizeExpress(source);
  let idx = 0;

  const peek = (offset = 0): ExpressToken => tokens[Math.min(idx + offset, tokens.length - 1)]!;

  const consume = (expected?: ExpressTokenKind): ExpressToken => {
    const tok = peek();
    if (expected !== undefined && tok.kind !== expected) {
      syntaxError(`Expected ${expected} but found ${tok.kind} (${JSON.stringify(tok.raw)}).`, tok);
    }
    if (idx < tokens.length - 1) idx++;
    return tok;
  };

  const spanOf = (tok: ExpressToken): ExpressSpan => ({ line: tok.line, column: tok.column });

  const parseDelimitedList = <T>(
    openKind: ExpressTokenKind,
    closeKind: ExpressTokenKind,
    unterminatedCode: string,
    label: string,
    parseItem: () => T,
  ): { readonly open: ExpressToken; readonly items: readonly T[] } => {
    const open = consume(openKind);
    const items: T[] = [];
    if (peek().kind === 'COMMA') syntaxError(`Unexpected leading comma in ${label}.`, peek());
    while (peek().kind !== closeKind) {
      if (peek().kind === 'EOF') {
        syntaxError(`Unterminated ${label}; expected ${closeKind}.`, peek(), unterminatedCode);
      }
      items.push(parseItem());
      if (peek().kind === 'COMMA') {
        consume('COMMA');
        if (peek().kind === 'COMMA') syntaxError(`Empty item between commas in ${label}.`, peek());
        if (peek().kind === closeKind) break;
      } else if (peek().kind !== closeKind) {
        syntaxError(
          `Expected "," or ${closeKind} in ${label}, found ${peek().kind} (${
            JSON.stringify(peek().raw)
          }).`,
          peek(),
        );
      }
    }
    consume(closeKind);
    return { open, items };
  };

  const parseStatement = (depth: number): ExpressStatementNode => {
    const first = peek();
    if ((first.kind === 'IDENTIFIER' || first.kind === 'PATH') && peek(1).kind === 'EQUALS') {
      if (first.kind === 'IDENTIFIER' && first.value === '_') {
        syntaxError('Cannot assign to skipped-argument sentinel "_".', first);
      }
      consume();
      consume('EQUALS');
      return {
        kind: 'assignment',
        targetKind: first.kind === 'PATH' ? 'path' : 'identifier',
        target: first.value,
        value: parseExpression(depth + 1),
        span: spanOf(first),
      };
    }
    return {
      kind: 'expression-statement',
      expression: parseExpression(depth + 1),
      span: spanOf(first),
    };
  };

  const parseCallArgs = (depth: number): readonly ExpressCallArgNode[] =>
    parseDelimitedList(
      'LPAREN',
      'RPAREN',
      'A2UI_EXPRESS_UNTERMINATED_CALL',
      'argument list',
      () => {
        const argTok = peek();
        if (argTok.kind === 'IDENTIFIER' && peek(1).kind === 'EQUALS') {
          if (argTok.value === '_') syntaxError('Cannot use "_" as a named argument key.', argTok);
          consume('IDENTIFIER');
          consume('EQUALS');
          return { name: argTok.value, value: parseExpression(depth + 1), span: spanOf(argTok) };
        }
        return { value: parseExpression(depth + 1), span: spanOf(argTok) };
      },
    ).items;

  const parseArray = (depth: number): ExpressExpressionNode => {
    const { open, items } = parseDelimitedList(
      'LBRACKET',
      'RBRACKET',
      'A2UI_EXPRESS_UNTERMINATED_ARRAY',
      'array literal',
      () => parseExpression(depth + 1),
    );
    return { kind: 'array', elements: items, span: spanOf(open) };
  };

  const parseMap = (depth: number): ExpressExpressionNode => {
    const { open, items } = parseDelimitedList<ExpressMapEntryNode>(
      'LBRACE',
      'RBRACE',
      'A2UI_EXPRESS_UNTERMINATED_MAP',
      'map literal',
      () => {
        const keyTok = peek();
        if (keyTok.kind !== 'IDENTIFIER' && keyTok.kind !== 'STRING') {
          syntaxError(
            `Expected identifier or double-quoted string as map key, found ${keyTok.kind}.`,
            keyTok,
          );
        }
        if (keyTok.kind === 'IDENTIFIER' && keyTok.value === '_') {
          syntaxError('Skipped-argument sentinel "_" cannot be used as a map key.', keyTok);
        }
        consume();
        consume('COLON');
        return { key: keyTok.value, value: parseExpression(depth + 1), span: spanOf(keyTok) };
      },
    );
    return { kind: 'map', entries: items, span: spanOf(open) };
  };

  const parseExpression = (depth: number): ExpressExpressionNode => {
    if (depth > MAX_AST_DEPTH) {
      syntaxError(
        `Express nesting depth exceeds limit (${MAX_AST_DEPTH}).`,
        peek(),
        'A2UI_EXPRESS_DEPTH_EXCEEDED',
      );
    }
    const tok = peek();
    switch (tok.kind) {
      case 'LBRACKET':
        return parseArray(depth);
      case 'LBRACE':
        return parseMap(depth);
      case 'PATH':
        consume('PATH');
        return { kind: 'path', path: tok.value, span: spanOf(tok) };
      case 'CHECK':
        consume('CHECK');
        return {
          kind: 'check',
          name: tok.value,
          args: peek().kind === 'LPAREN' ? parseCallArgs(depth) : [],
          span: spanOf(tok),
        };
      case 'SYSTEM_IDENTIFIER':
        consume('SYSTEM_IDENTIFIER');
        if (peek().kind !== 'LPAREN') {
          syntaxError(`System identifier "${tok.value}" must be called with parentheses.`, tok);
        }
        return {
          kind: 'call',
          callee: tok.value,
          isSystem: true,
          args: parseCallArgs(depth),
          span: spanOf(tok),
        };
      case 'IDENTIFIER':
        consume('IDENTIFIER');
        if (peek().kind === 'LPAREN') {
          if (tok.value === '_') {
            syntaxError('Skipped-argument sentinel "_" cannot be called as a function.', tok);
          }
          return {
            kind: 'call',
            callee: tok.value,
            isSystem: false,
            args: parseCallArgs(depth),
            span: spanOf(tok),
          };
        }
        return {
          kind: 'variable',
          name: tok.value,
          isSkipped: tok.value === '_',
          span: spanOf(tok),
        };
      case 'STRING':
        consume('STRING');
        return { kind: 'literal', value: tok.value, raw: tok.raw, span: spanOf(tok) };
      case 'NUMBER': {
        consume('NUMBER');
        const num = Number(tok.value);
        if (!Number.isFinite(num)) {
          syntaxError(`Invalid numeric literal "${tok.raw}".`, tok, 'A2UI_EXPRESS_INVALID_NUMBER');
        }
        return { kind: 'literal', value: num, raw: tok.raw, span: spanOf(tok) };
      }
      case 'BOOLEAN':
        consume('BOOLEAN');
        return { kind: 'literal', value: tok.value === 'true', raw: tok.raw, span: spanOf(tok) };
      case 'NULL':
        consume('NULL');
        return { kind: 'literal', value: null, raw: tok.raw, span: spanOf(tok) };
      default:
        syntaxError(
          `Unexpected token ${tok.kind} (${JSON.stringify(tok.raw)}) while parsing expression.`,
          tok,
        );
    }
  };

  const statements: ExpressStatementNode[] = [];
  while (peek().kind !== 'EOF') statements.push(parseStatement(0));
  return { kind: 'program', statements };
}

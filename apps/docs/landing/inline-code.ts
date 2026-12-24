/** Reads one line of code, for the server and for the browser: SQL, a request, or a value. */
import type { CodePiece } from './model.ts';
import type { Syntax } from '../content/code/highlight.ts';

const SQL =
  /^(?:(?:SELECT|INSERT|UPDATE|DELETE FROM|BEGIN|COMMIT)\b|(?:select|insert into|update|delete from) )/;
const REQUEST = /^(GET|POST|PUT|PATCH|DELETE)( \S+)(?:( )(\d+))?$/;

const SQL_PARTS = /'(?:[^']|'')*'|"[^"]*"|\$?\d+|\w+|\s+|[^\w\s]/g;
const SQL_WORDS = new Set(
  ('SELECT FROM WHERE AND OR LIMIT OFFSET INSERT INTO VALUES DEFAULT RETURNING UPDATE SET DELETE ' +
    'BEGIN COMMIT').split(' '),
);
/** The name after one of these is a table. */
const BEFORE_TABLE = new Set(['FROM', 'INTO', 'UPDATE']);

/** A name such as `send-invitation`, or a few words, has nothing to colour. */
const NAME = /^[A-Za-z][\w, -]*$/;

const VALUE_PARTS = /"[^"]*"|'[^']*'|\d+(?:\.\d+)?|[\w$]+|\s+|[^\w\s$]/g;
const LITERALS = new Set(['true', 'false', 'null', 'undefined']);

/** Neighbours with the same colour become one piece, and a space goes to the piece before it. */
function joined(pieces: readonly CodePiece[]): CodePiece[] {
  const out: [text: string, syntax: Syntax | ''][] = [];
  for (const [text, syntax = ''] of pieces) {
    const last = out.at(-1);
    if (last && (last[1] === syntax || !text.trim())) last[0] += text;
    else out.push([text, syntax]);
  }
  return out;
}

function sqlPieces(statement: string): CodePiece[] {
  const parts = statement.match(SQL_PARTS) ?? [];
  /** True from `from` to the end of the name after it, such as `"app"."members"`. */
  let isNamingTable = false;
  return parts.map((part, index): CodePiece => {
    if (!part.trim()) return [part];
    if (part === '.') return [part, 'punctuation'];
    const isInPath = parts[index + 1] === '.';
    const isTable = isNamingTable || isInPath;
    const word = part.toUpperCase();
    isNamingTable = BEFORE_TABLE.has(word) || isNamingTable && isInPath;
    if (part.startsWith("'")) return [part, 'string'];
    if (/^\$?\d/.test(part)) return [part, 'number'];
    if (SQL_WORDS.has(word)) return [part, 'keyword'];
    if (/^["\w]/.test(part)) return [part, isTable ? 'type' : 'property'];
    return [part, 'punctuation'];
  });
}

function valuePieces(code: string): CodePiece[] {
  const parts = code.match(VALUE_PARTS) ?? [];
  return parts.map((part, index): CodePiece => {
    if (!part.trim()) return [part];
    if (/^["']/.test(part)) return [part, 'string'];
    if (/^\d/.test(part) || LITERALS.has(part)) return [part, 'number'];
    if (!/^[\w$]/.test(part)) return [part, 'punctuation'];
    if (parts[index + 1] === ':') return [part, 'property'];
    if (parts[index - 1] === '<') return [part, 'type'];
    // A tool has a name and then its input, such as `invite { email: "jonas@example.com" }`.
    const isCalled = parts[index + 1] === '(' || index === 0 && parts[2] === '{';
    return isCalled ? [part, 'function'] : [part];
  });
}

/** The pieces of one line of code. A word that is no code keeps the colour of the text. */
export function readCode(code: string): CodePiece[] {
  if (SQL.test(code)) return joined(sqlPieces(code));
  if (NAME.test(code) && !LITERALS.has(code)) return [[code]];
  const request = REQUEST.exec(code);
  if (!request) return joined(valuePieces(code));
  const [, method, address, space, status] = request;
  const pieces: CodePiece[] = [[method, 'keyword'], [address]];
  return status ? [...pieces, [space], [status, 'number']] : pieces;
}

import { toCamelCase, toPascalCase } from '@std/text';
import {
  findMatchingDelimiter,
  insertIntoObjectLiteral,
  lineIndentation,
  parseObjectLiteralProperties,
  parseQualifiedProcedureName,
  skipTrivia,
} from '../contracts/object-literal-ast.ts';
import type { ContractVersion } from '../contracts/types.ts';

/**
 * Append a compiling handler stub to a service version router, supporting both flat procedures
 * (`createOrder`) and dot-qualified nested router groups (`customers.setDefaultBillingContact`)
 * (`#2922`).
 */
export function appendServiceHandler(
  source: string,
  serviceName: string,
  procedure: string,
  version: ContractVersion,
): string {
  const segments = parseQualifiedProcedureName(procedure);
  const suffix = version.slice(1);
  const rootOpen = routerObjectStart(source, `${toPascalCase(serviceName)}V${suffix}`);
  const rootClose = findMatchingDelimiter(source, rootOpen, '{', '}');

  const groupSegments = segments.slice(0, -1);
  const leaf = segments[segments.length - 1]!;
  let currentOpen = rootOpen;
  let currentClose = rootClose;
  let missingGroups: string[] = [];

  for (let i = 0; i < groupSegments.length; i++) {
    const seg = groupSegments[i]!;
    const props = parseObjectLiteralProperties(source, currentOpen, currentClose);
    const existing = props.find((prop) => prop.key === seg);
    if (!existing) {
      missingGroups = [...groupSegments.slice(i)];
      break;
    }
    if (source[existing.valueStart] !== '{') {
      const groupPath = groupSegments.slice(0, i + 1).join('.');
      throw new Error(
        `Cannot insert handler "${procedure}" into router group "${groupPath}" in ${serviceName} ${version}: "${seg}" is not an inline object literal (edit the referenced group module directly).`,
      );
    }
    currentOpen = existing.valueStart;
    currentClose = findMatchingDelimiter(source, currentOpen, '{', '}');
  }

  if (missingGroups.length === 0) {
    const targetProps = parseObjectLiteralProperties(source, currentOpen, currentClose);
    if (targetProps.some((prop) => prop.key === leaf)) {
      throw new Error(`Handler "${procedure}" already exists in ${serviceName} ${version}.`);
    }
  }

  const camel = toCamelCase(serviceName);
  const contextual = `${camel}V${suffix}`;
  const route = new RegExp(`const\\s+${escapeRegExp(contextual)}\\s*=`).test(source)
    ? `${contextual}.${procedure}`
    : `${version}.${camel}.${procedure}`;

  const baseIndent = computeChildIndentation(source, currentOpen, currentClose);
  const leafIndent = `${baseIndent}${'  '.repeat(missingGroups.length)}`;
  const handlerLines = [
    `${leafIndent}${leaf}: ${route}.handler(async ({ input }) => {`,
    `${leafIndent}  void input;`,
    `${leafIndent}  throw new Error('Not implemented: ${procedure}');`,
    `${leafIndent}}),`,
  ].join('\n');

  let entry = handlerLines;
  for (let i = missingGroups.length - 1; i >= 0; i--) {
    const indent = `${baseIndent}${'  '.repeat(i)}`;
    entry = `${indent}${missingGroups[i]}: {\n${entry}\n${indent}},`;
  }

  return insertIntoObjectLiteral(source, currentOpen, currentClose, entry);
}

function routerObjectStart(source: string, name: string): number {
  const declRe = new RegExp(
    `export\\s+const\\s+${escapeRegExp(name)}\\b(?:\\s*:[^=]*)?\\s*=`,
  );
  const declMatch = declRe.exec(source);
  if (declMatch) {
    const afterEq = skipTrivia(source, declMatch.index + declMatch[0].length);
    const open = source[afterEq] === '{' ? afterEq : source.indexOf('{', afterEq);
    if (open < 0) throw new Error('Service router opening brace was not found.');
    return open;
  }
  const factory = new RegExp(
    `export\\s+function\\s+create${escapeRegExp(name)}\\s*\\([^)]*\\)(?:\\s*:[\\s\\S]*?)?\\s*\\{`,
  )
    .exec(source);
  if (!factory) throw new Error('Service router declaration was not found.');
  const bodyStart = factory.index + factory[0].length - 1;
  const bodyEnd = findMatchingDelimiter(source, bodyStart, '{', '}');
  const returnedObject = /\breturn\s*\{/.exec(source.slice(bodyStart, bodyEnd));
  if (!returnedObject) throw new Error('Service router returned object was not found.');
  return bodyStart + returnedObject.index + returnedObject[0].length - 1;
}

function computeChildIndentation(source: string, open: number, close: number): string {
  const props = parseObjectLiteralProperties(source, open, close);
  if (props.length > 0) {
    const indent = lineIndentation(source, props[0]!.keyStart);
    if (indent.length > 0) return indent;
  }
  return `${lineIndentation(source, open)}  `;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

import {
  findMatchingDelimiter,
  insertIntoObjectLiteral,
  lineIndentation,
  parseObjectLiteralProperties,
  parseQualifiedProcedureName,
  skipTrivia,
} from './object-literal-ast.ts';
import type { ContractProcedure, ContractVersion } from './types.ts';

/** HTTP methods supported by generated contract routes. */
export const CONTRACT_HTTP_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'QUERY',
] as const;

/** HTTP method accepted by `contract add-route`. */
export type ContractHttpMethod = typeof CONTRACT_HTTP_METHODS[number];

const BUILDER_EXPR_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

/** Rewrite versioned symbols and prose while promoting a contract source file. */
export function promoteContractSource(
  source: string,
  from: ContractVersion,
  to: ContractVersion,
): string {
  const fromNumber = from.slice(1);
  const toNumber = to.slice(1);
  return source
    .replaceAll(`V${fromNumber}`, `V${toNumber}`)
    .replaceAll(`Version ${fromNumber}`, `Version ${toNumber}`)
    .replaceAll(`version ${fromNumber}`, `version ${toNumber}`);
}

/**
 * Append a typed oRPC route to a contract object, supporting both flat procedures (`createOrder`)
 * and dot-qualified nested groups (`customers.setDefaultBillingContact`) as well as explicit or
 * neighbouring custom contract builders (`#2922`).
 */
export function appendContractRoute(
  source: string,
  contractName: string,
  version: ContractVersion,
  procedure: string,
  method: ContractHttpMethod,
  path: string,
  input = 'z.object({})',
  output = 'z.unknown()',
  builder?: string,
): string {
  const segments = parseQualifiedProcedureName(procedure);
  if (!path.startsWith('/')) {
    throw new Error(`Invalid route path "${path}". Paths must start with '/'.`);
  }
  if (builder !== undefined) {
    if (!BUILDER_EXPR_RE.test(builder)) {
      throw new Error(
        `Invalid builder "${builder}". Expected a TypeScript identifier or member expression (e.g. "adminMutatingContract").`,
      );
    }
    const rootIdent = builder.split('.')[0]!;
    if (!isIdentifierDeclaredInSource(source, rootIdent)) {
      throw new Error(
        `Builder "${builder}" was not found in ${contractName} ${version}. Import or declare "${rootIdent}" in the contract file before passing --builder.`,
      );
    }
  }

  const suffix = version.slice(1);
  const pascal = contractName.split(/[-_\s]+/).filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1)).join('');
  const contractObject = findContractObjectBounds(source, `${pascal}ContractV${suffix}`);
  if (!contractObject) {
    throw new Error(`Contract declaration ${pascal}ContractV${suffix} was not found.`);
  }

  const groupSegments = segments.slice(0, -1);
  const leaf = segments[segments.length - 1]!;
  let currentOpen = contractObject.open;
  let currentClose = contractObject.close;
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
        `Cannot insert "${procedure}" into nested group "${groupPath}" in ${contractName} ${version}: "${seg}" is not an inline object literal (edit the referenced group definition directly).`,
      );
    }
    currentOpen = existing.valueStart;
    currentClose = findMatchingDelimiter(source, currentOpen, '{', '}');
  }

  if (missingGroups.length === 0) {
    const targetProps = parseObjectLiteralProperties(source, currentOpen, currentClose);
    if (targetProps.some((prop) => prop.key === leaf)) {
      throw new Error(`Procedure "${procedure}" already exists in ${contractName} ${version}.`);
    }
  }

  const resolvedBuilder = builder ??
    detectNeighbourBuilder(source, currentOpen, currentClose) ??
    detectNeighbourBuilder(source, contractObject.open, contractObject.close) ??
    'oc';

  const baseIndent = computeChildIndentation(source, currentOpen, currentClose);
  const escapedPath = path.replaceAll("'", "\\'");
  const leafIndent = `${baseIndent}${'  '.repeat(missingGroups.length)}`;
  const routeLines = [
    `${leafIndent}${leaf}: ${resolvedBuilder}`,
    `${leafIndent}  .meta(routeMeta({ method: '${method}', path: '${escapedPath}' }))`,
    `${leafIndent}  .input(${input})`,
    `${leafIndent}  .output(${output}),`,
  ].join('\n');

  let entry = routeLines;
  for (let i = missingGroups.length - 1; i >= 0; i--) {
    const indent = `${baseIndent}${'  '.repeat(i)}`;
    entry = `${indent}${missingGroups[i]}: {\n${entry}\n${indent}},`;
  }

  const updated = insertIntoObjectLiteral(source, currentOpen, currentClose, entry);
  if (isIdentifierDeclaredInSource(source, 'routeMeta')) return updated;
  return `import { routeMeta } from '@netscript/contracts';\n${updated}`;
}

/**
 * Parse route metadata from a contract source file, recursively descending into nested resource
 * groups and recognizing procedures built with any base or custom wrapper builder (`#2922`).
 */
export function inspectContractSource(source: string, exportName?: string): ContractProcedure[] {
  const procedures: ContractProcedure[] = [];
  const root = (exportName ? findContractObjectBounds(source, exportName) : undefined) ??
    findAnyExportedContractObject(source);
  if (!root) return procedures;

  const localObjects = collectTopLevelObjectLiterals(source);
  const visited = new Set<number>();

  const walkObject = (open: number, close: number, prefix: string): void => {
    if (visited.has(open)) return;
    visited.add(open);
    const props = parseObjectLiteralProperties(source, open, close);
    for (const prop of props) {
      const qualified = prefix ? `${prefix}.${prop.key}` : prop.key;
      if (source[prop.valueStart] === '{') {
        const nestedClose = findMatchingDelimiter(source, prop.valueStart, '{', '}');
        walkObject(prop.valueStart, nestedClose, qualified);
        continue;
      }
      const parsed = parseProcedureExpression(prop.valueText, qualified);
      if (parsed) {
        procedures.push(parsed);
        continue;
      }
      // Follow same-file `const customersGroup = { ... }` references (both shorthand and `key: ident`)
      const trimmedVal = prop.valueText.replace(/\s+as\s+const$/, '').trim();
      if (/^[A-Za-z_$][\w$]*$/.test(trimmedVal)) {
        const referenced = localObjects.get(trimmedVal);
        if (referenced) {
          walkObject(referenced.open, referenced.close, qualified);
        }
      }
    }
  };

  walkObject(root.open, root.close, '');
  return procedures;
}

function parseProcedureExpression(
  expr: string,
  qualifiedName: string,
): ContractProcedure | undefined {
  const routeCall = /\.\s*(?:meta\s*\(\s*routeMeta|route)\s*\(/.exec(expr);
  if (!routeCall) return undefined;
  const openParen = routeCall.index + routeCall[0].length - 1;
  let closeParen: number;
  try {
    closeParen = findMatchingDelimiter(expr, openParen, '(', ')');
  } catch {
    return undefined;
  }
  const routeArg = expr.slice(openParen + 1, closeParen);
  const method = routeArg.match(/\bmethod\s*:\s*['"]([A-Za-z]+)['"]/)?.[1]?.toUpperCase();
  if (!method) return undefined;
  const path = routeArg.match(/\bpath\s*:\s*['"]([^'"]+)['"]/)?.[1] ?? null;
  return {
    name: qualifiedName,
    method,
    path,
    input: chainExpression(expr, 'input'),
    output: chainExpression(expr, 'output'),
  };
}

function detectNeighbourBuilder(
  source: string,
  open: number,
  close: number,
): string | undefined {
  const props = parseObjectLiteralProperties(source, open, close);
  for (const prop of props) {
    if (source[prop.valueStart] === '{') continue;
    const extracted = extractRootBuilder(prop.valueText);
    if (extracted) return extracted;
  }
  // Check nested groups within this scope as secondary fallback
  for (const prop of props) {
    if (source[prop.valueStart] !== '{') continue;
    const nestedClose = findMatchingDelimiter(source, prop.valueStart, '{', '}');
    const nested = detectNeighbourBuilder(source, prop.valueStart, nestedClose);
    if (nested) return nested;
  }
  return undefined;
}

function extractRootBuilder(expr: string): string | undefined {
  if (!/\.\s*(?:meta\s*\(\s*routeMeta|route)\s*\(/.test(expr)) return undefined;
  const match = expr.match(/^([A-Za-z_$][\w$]*)\s*\./);
  return match?.[1];
}

function findContractObjectBounds(
  source: string,
  exportName: string,
): { readonly open: number; readonly close: number } | undefined {
  const declRe = new RegExp(
    `export\\s+const\\s+${escapeRegExp(exportName)}\\b(?:\\s*:[\\s\\S]*?)?\\s*=`,
  );
  const match = declRe.exec(source);
  if (!match) return undefined;
  const afterEq = skipTrivia(source, match.index + match[0].length);
  const open = source[afterEq] === '{' ? afterEq : source.indexOf('{', afterEq);
  if (open < 0) return undefined;
  return { open, close: findMatchingDelimiter(source, open, '{', '}') };
}

function findAnyExportedContractObject(
  source: string,
): { readonly open: number; readonly close: number } | undefined {
  // 1. Prefer the exact object passed to `implement(<ContractIdent>)` when present.
  const implementRe = /\bimplement\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/g;
  for (const match of source.matchAll(implementRe)) {
    const target = match[1];
    if (!target) continue;
    const bounds = findContractObjectBounds(source, target);
    if (bounds) return bounds;
  }
  // 2. Otherwise prefer exported `*ContractV<N>` objects, deprioritizing `*CrudContractV<N>` helpers.
  const preferred = /export\s+const\s+([A-Za-z_$][\w$]*ContractV\d+)\b(?:\s*:[^=]*)?\s*=/g;
  let helperFallback: { readonly open: number; readonly close: number } | undefined;
  for (const match of source.matchAll(preferred)) {
    const name = match[1] ?? '';
    const afterEq = skipTrivia(source, match.index! + match[0].length);
    if (source[afterEq] === '{') {
      const bounds = { open: afterEq, close: findMatchingDelimiter(source, afterEq, '{', '}') };
      if (!/CrudContractV\d+$/.test(name)) return bounds;
      helperFallback ??= bounds;
    }
  }
  if (helperFallback) return helperFallback;
  // 3. Fallback to any exported top-level object literal.
  const fallback = /export\s+const\s+[A-Za-z_$][\w$]*\b(?:\s*:[^=]*)?\s*=/g;
  for (const match of source.matchAll(fallback)) {
    const afterEq = skipTrivia(source, match.index! + match[0].length);
    if (source[afterEq] === '{') {
      return { open: afterEq, close: findMatchingDelimiter(source, afterEq, '{', '}') };
    }
  }
  return undefined;
}

function collectTopLevelObjectLiterals(
  source: string,
): Map<string, { readonly open: number; readonly close: number }> {
  const map = new Map<string, { readonly open: number; readonly close: number }>();
  const constRe = /\bconst\s+([A-Za-z_$][\w$]*)\b(?:\s*:[^=]*)?\s*=/g;
  for (const match of source.matchAll(constRe)) {
    const afterEq = skipTrivia(source, match.index! + match[0].length);
    if (source[afterEq] === '{') {
      try {
        map.set(match[1]!, {
          open: afterEq,
          close: findMatchingDelimiter(source, afterEq, '{', '}'),
        });
      } catch {
        // Ignore malformed local object literal
      }
    }
  }
  return map;
}

function isIdentifierDeclaredInSource(source: string, ident: string): boolean {
  const escaped = escapeRegExp(ident);
  const patterns = [
    new RegExp(`\\bimport\\s+(?:type\\s+)?${escaped}\\b`),
    new RegExp(`\\bimport\\s*\\{[\\s\\S]*?\\b${escaped}\\b[\\s\\S]*?\\}`),
    new RegExp(`\\bimport\\s*\\*\\s*as\\s+${escaped}\\b`),
    new RegExp(`\\b(?:const|let|var|function)\\s+${escaped}\\b`),
  ];
  return patterns.some((re) => re.test(source));
}

function computeChildIndentation(source: string, open: number, close: number): string {
  const props = parseObjectLiteralProperties(source, open, close);
  if (props.length > 0) {
    const indent = lineIndentation(source, props[0]!.keyStart);
    if (indent.length > 0) return indent;
  }
  return `${lineIndentation(source, open)}  `;
}

function chainExpression(chain: string, method: string): string | null {
  const markerRe = new RegExp(`\\.\\s*${escapeRegExp(method)}\\s*\\(`);
  const match = markerRe.exec(chain);
  if (!match) return null;
  const open = chain.indexOf('(', match.index);
  if (open < 0) return null;
  try {
    const close = findMatchingDelimiter(chain, open, '(', ')');
    return chain.slice(open + 1, close).trim().replace(/\s+/g, ' ');
  } catch {
    return null;
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

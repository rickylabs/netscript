import { balancedEnd } from '../variant-lexical.ts';
import {
  bindingOffsets,
  type ImportDeclaration,
  type ImportedName,
  type ModuleEdits,
  readModuleReferences,
} from './module-edits.ts';
import { typeArgumentsEnd } from './source-scan.ts';

const RUNTIME = '@netscript/fresh-runtime/runtime';
const TYPES = '@netscript/fresh-runtime/types';
// `@netscript/fresh/error` owns display helpers only. The throwable class lives in the runtime.
const ERRORS = '@netscript/fresh-runtime/errors';

interface Target {
  readonly module: string;
  /** Exported name when Fresh 3 renamed the type. The local name never changes. */
  readonly name?: string;
  /** Required type arguments, where Fresh 2 supplied `unknown` defaults. */
  readonly typeArguments?: number;
}

/** Fresh 2 exports with a direct Fresh 3 replacement. */
const REPLACEMENTS: Readonly<Record<string, Target>> = {
  createDefine: { module: '@netscript/fresh/server' },
  HttpError: { module: ERRORS },
  Partial: { module: RUNTIME },
  PartialProps: { module: RUNTIME },
  Head: { module: RUNTIME },
  PageProps: { module: TYPES, typeArguments: 2 },
  FreshContext: { module: TYPES, name: 'HandlerContext', typeArguments: 1 },
  Context: { module: TYPES, name: 'HandlerContext', typeArguments: 1 },
  Middleware: { module: TYPES, typeArguments: 1 },
  MiddlewareFn: { module: TYPES, name: 'Middleware', typeArguments: 1 },
  RouteConfig: { module: TYPES },
  Define: { module: TYPES, typeArguments: 1 },
};

/** Fresh 2 exports that need a decision from the app's author. */
const MANUAL: Readonly<Record<string, string>> = {
  App: "compose the app with defineFreshApp() from '@netscript/fresh/server'",
  page: 'return { data, headers, status } from the handler',
  staticFiles: 'remove it; the Fresh 3 server serves static/ itself',
  asset: 'import the file through Vite and use the resulting URL',
  assetSrcSet: 'import the files through Vite and use the resulting URLs',
  RouteHandler: "use Handler<State, Data> from '@netscript/fresh-runtime/types'",
  HandlerFn: "use RequestHandler<State, Data> from '@netscript/fresh-runtime/types'",
  HandlerByMethod: "use Handler<State, Data> from '@netscript/fresh-runtime/types'",
  cors: 'move this policy into an app-owned middleware',
  csp: 'move this policy into an app-owned middleware',
  csrf: 'move this policy into an app-owned middleware',
  ipFilter: 'move this policy into an app-owned middleware',
  trailingSlashes: 'move this policy into an app-owned middleware',
};

const FRESH = /^(?:(?:jsr:\/?)?@fresh\/core(?:@[^/]+)?|fresh)(\/runtime)?$/;
const LEGACY = /^(?:(?:jsr:\/?)?@fresh\/[\w-]+(?:@[^/]+)?|fresh)(?:\/.*)?$/;

/** Files worth scanning for this migration. */
export const FRESH3_RELEVANT: RegExp = /['"](?:(?:jsr:\/?)?@fresh\/|fresh['"/])|\bhandler\b/;

/** Route modules own `handlers`; Fresh 3 keeps the `handler` export for `_middleware` only. */
export function isRouteModule(path: string): boolean {
  if (!/^routes\/.*\.[jt]sx?$/.test(path) || /(?:\.d|_test|\.test)\.[jt]sx?$/.test(path)) {
    return false;
  }
  return !path.split('/').some((part) => part.startsWith('_') || part.startsWith('(_'));
}

/** Rewrite one module from Fresh 2 to the NetScript Fresh 3 runtime. */
export function rewriteFresh3Source(
  path: string,
  edits: ModuleEdits,
  renamedRoutes: ReadonlySet<string>,
): void {
  const handled = new Set<string>();
  for (const declaration of edits.imports) {
    if (FRESH.test(declaration.module) && declaration.named) {
      handled.add(declaration.module);
      for (const binding of declaration.names) rewriteBinding(edits, declaration, binding);
    }
    const route = routeTarget(path, declaration.module);
    const handler = declaration.names.find((item) => item.name === 'handler');
    if (route && handler && renamedRoutes.has(route)) {
      edits.removeImport(declaration, handler);
      edits.addImport(declaration, declaration.module, { ...handler, name: 'handlers' });
    }
  }
  for (const reference of readModuleReferences(edits.scan)) {
    if (!LEGACY.test(reference.module)) continue;
    const declaration = edits.imports.find((item) =>
      item.start < reference.start && reference.end <= item.end
    );
    if (declaration && handled.has(declaration.module) && declaration.named) continue;
    edits.report(
      reference.start,
      `'${reference.module}' is not part of Fresh 3; import the names you need from '@netscript/fresh' or '@netscript/fresh-runtime'.`,
    );
  }
  if (renamedRoutes.has(path)) renameHandler(edits);
}

function rewriteBinding(
  edits: ModuleEdits,
  declaration: ImportDeclaration,
  binding: ImportedName,
): void {
  if (binding.name === 'IS_BROWSER') {
    if (inlineBrowserCheck(edits, binding.local, declaration)) {
      edits.removeImport(declaration, binding);
    }
    return;
  }
  const target = REPLACEMENTS[binding.name];
  if (!target) {
    const advice = MANUAL[binding.name] ??
      "use the matching export of '@netscript/fresh' or '@netscript/fresh-runtime'";
    edits.report(declaration.start, `'${binding.name}' is not part of Fresh 3; ${advice}.`);
    return;
  }
  edits.removeImport(declaration, binding);
  edits.addImport(declaration, target.module, {
    name: target.name ?? binding.name,
    local: binding.local,
    type: binding.type || declaration.type || target.module === TYPES,
  });
  if (target.typeArguments) {
    for (const offset of references(edits, binding.local)) {
      completeTypeArguments(edits, offset + binding.local.length, target.typeArguments);
    }
  }
}

/** References outside every import clause. */
function references(edits: ModuleEdits, local: string): number[] {
  return bindingOffsets(edits.scan.code, local).filter((offset) =>
    !edits.imports.some((item) => item.start <= offset && offset < item.end)
  );
}

function completeTypeArguments(edits: ModuleEdits, at: number, count: number): void {
  const { code } = edits.scan;
  const end = typeArgumentsEnd(code, at);
  if (end === at) {
    edits.replace(at, at, `<${Array(count).fill('unknown').join(', ')}>`);
    return;
  }
  let present = 1;
  for (let i = at + 1; i < end - 1; i++) {
    if ('{(['.includes(code[i])) i = balancedEnd(code, i) - 1;
    else if (code[i] === '<') i = typeArgumentsEnd(code, i) - 1;
    else if (code[i] === ',' && code.slice(i + 1, end - 1).trim()) present++;
  }
  if (present < count) edits.replace(end - 1, end - 1, ', unknown'.repeat(count - present));
}

/** Replace the deprecated constant with the platform check it stood for. */
function inlineBrowserCheck(
  edits: ModuleEdits,
  local: string,
  declaration: ImportDeclaration,
): boolean {
  const { code } = edits.scan;
  for (const offset of references(edits, local)) {
    const end = offset + local.length;
    const before = code.slice(0, offset).trimEnd();
    const after = code.slice(end).trimStart();
    const listed = /[{,]$/.test(before);
    const inObject = listed && enclosingObject(edits, offset);
    if (inObject && after.startsWith(':')) continue;
    if (
      /\b(?:const|let|var|typeof)$/.test(before) || /^(?:=(?!=)|=>)/.test(after) ||
      (inObject && /\bexport\s*(?:type\s*)?\{[^}]*$/.test(before))
    ) {
      edits.report(
        offset,
        `'${declaration.module}' no longer exports IS_BROWSER; replace this use with typeof document !== 'undefined'.`,
      );
      return false;
    }
    if (inObject && /^[,}]/.test(after)) {
      edits.replace(offset, end, `${local}: typeof document !== 'undefined'`);
      continue;
    }
    const negated = /(?<!!)!$/.test(before);
    const left = negated ? before.slice(0, -1).trimEnd() : before;
    const safe = /(?:^|[(,{?:;[}]|(?<![=!<>])=|=>|&&|\|\||\breturn)$/.test(left) &&
      /^(?:$|[),;}?:\]]|&&|\|\|)/.test(after) && !/^\?[?.]/.test(after);
    const check = `typeof document ${negated ? '===' : '!=='} 'undefined'`;
    edits.replace(negated ? before.length - 1 : offset, end, safe ? check : `(${check})`);
  }
  return true;
}

/** The nearest bracket still open at an offset, or -1 at module level. */
function enclosingOpen(code: string, offset: number): number {
  let depth = 0;
  for (let i = offset - 1; i >= 0; i--) {
    if (')]}'.includes(code[i])) depth++;
    if ('([{'.includes(code[i]) && depth-- === 0) return i;
  }
  return -1;
}

/** Whether the nearest open bracket is a brace outside JSX and template expressions. */
function enclosingObject(edits: ModuleEdits, offset: number): boolean {
  const { code, containers } = edits.scan;
  const open = enclosingOpen(code, offset);
  return code[open] === '{' && !containers.has(open) && code[open - 1] !== '$';
}

/** Whether an offset is a parameter of a function instead of a call argument. */
function isParameter(code: string, offset: number): boolean {
  const open = enclosingOpen(code, offset);
  if (code[open] !== '(') return false;
  return /^\s*(?::\s*[^=;{]+)?=>/.test(code.slice(balancedEnd(code, open))) ||
    /\bfunction\s*\*?\s*[\w$]*\s*$/.test(code.slice(0, open));
}

function isMethod(code: string, offset: number): boolean {
  return /^\s*(?::[^;{]+)?\{/.test(code.slice(balancedEnd(code, code.indexOf('(', offset))));
}

const HANDLER_EXPORT =
  /(?<![\w$.])export\s+(?:const|let|var|(?:async\s+)?function\s*\*?)\s+handler\b/g;

/** Whether a route exports its handler under the Fresh 2 name. */
export function exportsLegacyHandler(code: string): boolean {
  return code.search(HANDLER_EXPORT) >= 0 || handlerInExportList(code) !== undefined;
}

function handlerInExportList(code: string): number | undefined {
  for (const match of code.matchAll(/(?<![\w$.])export\s*\{([^}]*)\}/g)) {
    const name = /(?<![\w$])(?:as\s+)?handler(?=\s*(?:,|$))/.exec(match[1]);
    if (name) return match.index + match[0].indexOf('{') + 1 + name.index;
  }
  return undefined;
}

function renameHandler(edits: ModuleEdits): void {
  const { code } = edits.scan;
  if (bindingOffsets(code, 'handlers').some((offset) => !/^\s*:/.test(code.slice(offset + 8)))) {
    edits.report(
      code.search(/\bhandler\b/),
      "'handlers' is already used in this route; rename it, then export the route handler as 'handlers'.",
    );
    return;
  }
  const listed = handlerInExportList(code);
  if (listed !== undefined) {
    const aliased = /^as\s/.test(code.slice(listed));
    const end = listed + /^(?:as\s+)?handler/.exec(code.slice(listed))![0].length;
    edits.replace(listed, end, aliased ? 'as handlers' : 'handler as handlers');
    return;
  }
  const [declaration] = code.matchAll(HANDLER_EXPORT);
  const name = declaration.index + declaration[0].length - 'handler'.length;
  for (const offset of bindingOffsets(code, 'handler')) {
    const before = code.slice(0, offset).trimEnd();
    const after = code.slice(offset + 7).trimStart();
    if (offset !== name && (/\b(?:const|let|var|function)$/.test(before) || /^=>/.test(after))) {
      edits.report(
        offset,
        "a nested 'handler' shadows the route export; rename it, then run the migration again.",
      );
      return;
    }
    const inObject = /[{,]$/.test(before) && enclosingObject(edits, offset);
    if (inObject && after.startsWith(':')) continue;
    if (inObject && after[0] === '(' && isMethod(code, offset)) continue;
    if (/[(,]$/.test(before) && isParameter(code, offset)) {
      edits.report(
        offset,
        "a 'handler' parameter shadows the route export; rename it, then run the migration again.",
      );
      return;
    }
    const shorthand = inObject && /^[,}]/.test(after);
    edits.replace(offset, offset + 7, shorthand ? 'handler: handlers' : 'handlers');
  }
}

/** Resolve an app-relative import to the route file it names. */
function routeTarget(from: string, module: string): string | undefined {
  if (module.startsWith('@app/')) return module.slice('@app/'.length);
  if (!/^\.\.?\//.test(module)) return undefined;
  const parts = from.split('/').slice(0, -1);
  for (const part of module.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
}

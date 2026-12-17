import { balancedEnd } from '../variant-lexical.ts';
import { bindingOffsets, escapePattern, type ModuleEdits } from './module-edits.ts';
import { type JsxElement, typeArgumentsEnd } from './source-scan.ts';

const PREACT = 'preact';
const JSX_MODULES = new Set([PREACT, 'preact/compat', 'preact/jsx-runtime']);
const HOOK_MODULES = new Set(['preact/hooks', 'preact/compat']);

/** Types Preact 11 still declares in its JSX namespace. */
const JSX_NAMESPACE = new Set([
  'Element',
  'ElementAttributesProperty',
  'ElementChildrenAttribute',
  'ElementClass',
  'ElementType',
  'IntrinsicAttributes',
  'IntrinsicElements',
  'IntrinsicHTMLElements',
  'IntrinsicMathMLElements',
  'IntrinsicSVGElements',
  'LibraryManagedAttributes',
]);

/** DOM types Preact 10 re-exported through JSX and Preact 11 exports only from `preact`. */
const DOM_TYPE =
  /^(?:\w*Attributes|\w*EventHandler|Targeted\w+Event|TargetedEvent|(?:Command|Snap|Toggle)Event(?:Init)?|\w*CSSProperties|\w*AriaRole|Booleanish|DetailedHTMLProps|HTMLAttribute(?:AnchorTarget|CrossOrigin|ReferrerPolicy)|HTMLInputTypeAttribute|SignalLike|Signalish|UnpackSignal)$/;

/** Files worth scanning for this migration. */
export const PREACT11_RELEVANT: RegExp = /\bJSX\b|\buseRef\b|\blistitem\b/;

/** Rewrite one module for the Preact 11 type surface. */
export function rewritePreact11Source(_path: string, edits: ModuleEdits): void {
  const { code } = edits.scan;
  for (const match of code.matchAll(/\bnamespace\s+JSX\s*(?=\{)/g)) {
    const open = match.index + match[0].length;
    const body = code.slice(open, balancedEnd(code, open));
    for (const member of body.matchAll(/\binterface\s+([\w$]+)/g)) {
      if (JSX_NAMESPACE.has(member[1]) || !DOM_TYPE.test(member[1])) continue;
      edits.report(
        open + member.index,
        `Preact 11 reads ${
          member[1]
        } from 'preact'; move this augmentation out of the JSX namespace.`,
      );
    }
  }
  rewriteJsxTypes(edits);
  rewriteUseRef(edits);
  for (const element of edits.scan.elements) {
    if (element.name === 'a') rewriteListItemLink(edits, element);
  }
}

function rewriteJsxTypes(edits: ModuleEdits): void {
  const { source, code } = edits.scan;
  for (const declaration of edits.imports) {
    if (!JSX_MODULES.has(declaration.module)) continue;
    for (const binding of declaration.names) {
      const direct = binding.name === 'JSX';
      if (
        !direct && !(declaration.module === PREACT && /^(?:h|createElement)$/.test(binding.name))
      ) {
        continue;
      }
      const path = escapePattern(binding.local) + (direct ? '' : '\\s*\\.\\s*JSX');
      const members = memberTypes(code, path);
      let moved = 0;
      for (const { start, end, name } of members) {
        const target = domType(edits, start, name);
        if (!target) continue;
        moved++;
        const { local, exists } = edits.localName(PREACT, name, 'Preact');
        edits.replace(start, end, local);
        if (!exists) edits.addImport(declaration, PREACT, { name, local, type: true });
      }
      // The clause itself is one reference. Drop the namespace once nothing else reads it.
      if (direct && moved && bindingOffsets(code, binding.local).length === moved + 1) {
        edits.removeImport(declaration, binding);
      }
    }
    if (declaration.namespace) {
      dropNamespace(edits, escapePattern(declaration.namespace) + '\\s*\\.\\s*');
    }
  }
  // Inline `import('preact').JSX.HTMLAttributes` types need no import declaration.
  for (
    const match of code.matchAll(/(?<![\w$.])import\s*\(\s*(['"])( *)\1\s*\)\s*\.\s*JSX\s*\./g)
  ) {
    const at = source.indexOf(match[1], match.index) + 1;
    if (!JSX_MODULES.has(source.slice(at, at + match[2].length))) continue;
    const jsx = match.index + match[0].lastIndexOf('JSX');
    const name = /^\s*([\w$]+)/.exec(code.slice(match.index + match[0].length))?.[1] ?? '';
    if (domType(edits, jsx, name)) edits.replace(jsx, match.index + match[0].length, '');
  }
}

function dropNamespace(edits: ModuleEdits, prefix: string): void {
  for (const { start, end, name } of memberTypes(edits.scan.code, prefix + 'JSX')) {
    if (!domType(edits, start, name)) continue;
    const text = edits.scan.source.slice(start, end);
    edits.replace(start, end, text.replace(/\bJSX\s*\.\s*/, ''));
  }
}

function memberTypes(code: string, path: string) {
  const pattern = new RegExp(`(?<![\\w$.])${path}\\s*\\.\\s*([\\w$]+)`, 'g');
  return Array.from(code.matchAll(pattern), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    name: match[1],
  }));
}

function domType(edits: ModuleEdits, offset: number, name: string): boolean {
  if (JSX_NAMESPACE.has(name)) return false;
  if (DOM_TYPE.test(name)) return true;
  edits.report(
    offset,
    `JSX.${name} has no Preact 11 equivalent; replace it with an app-owned type.`,
  );
  return false;
}

/** Preact 11 requires an explicit initial value. DOM element refs need `null` for `ref={...}`. */
const DOM_REF_TYPE = /\b(?:HTML\w*Element|SVG\w*Element|MathMLElement|Element|Node)\b/;

function rewriteUseRef(edits: ModuleEdits): void {
  const { code } = edits.scan;
  for (const declaration of edits.imports) {
    if (!HOOK_MODULES.has(declaration.module)) continue;
    const local = declaration.names.find((item) => item.name === 'useRef')?.local;
    for (const offset of local ? bindingOffsets(code, local) : []) {
      const argsStart = offset + local!.length;
      const open = typeArgumentsEnd(code, argsStart);
      const empty = /^\(\s*\)/.exec(code.slice(open, open + 256));
      if (!empty) continue;
      const typeArgs = code.slice(argsStart, open);
      const initial = DOM_REF_TYPE.test(typeArgs) ? 'null' : 'undefined';
      edits.replace(open + 1, open + empty[0].length - 1, initial);
    }
  }
}

/** Preact 11 types reject `role='listitem'` on a link, so the role moves to a wrapper. */
function rewriteListItemLink(edits: ModuleEdits, element: JsxElement): void {
  const { source } = edits.scan;
  const role = element.attributes.find((item) => item.name === 'role');
  if (!role?.value.includes('listitem')) return;
  if (role.kind !== 'string' || role.value !== 'listitem') {
    edits.report(
      role.start,
      "<a> cannot have a computed 'listitem' role in Preact 11; wrap the link in <div role='listitem'>.",
    );
    return;
  }
  if (element.attributes.some((item) => item.kind === 'spread')) {
    edits.report(
      role.start,
      "<a role='listitem'> spreads other props; move the role and key to a <div role='listitem'> wrapper.",
    );
    return;
  }
  const key = element.attributes.find((item) => item.name === 'key');
  const drop = (start: number, end: number) => {
    let from = start;
    while (/\s/.test(source[from - 1])) from--;
    edits.replace(from, end, '');
  };
  drop(role.start, role.end);
  if (key) drop(key.start, key.end);
  const keyText = key ? ' ' + source.slice(key.start, key.end) : '';
  const roleText = source.slice(role.start, role.end);
  edits.replace(element.start, element.start, `<div${keyText} ${roleText}>`);
  edits.replace(element.end, element.end, '</div>');
}

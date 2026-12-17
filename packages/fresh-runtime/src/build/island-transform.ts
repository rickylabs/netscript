// Adapted from @frsh/fresh dist/build/island-transform.js. See THIRD_PARTY_NOTICES.md.
import MagicString from 'magic-string';
import { parseSync } from 'rolldown/utils';

/** Stamp only runtime functions on the server. Preserve the source map for TSX errors. */
export function transformIsland(
  code: string,
  id: string,
  specifier: string,
): { code: string; map: string } {
  const result = parseSync(id, code);
  if (result.errors.length) throw new SyntaxError(id + ': ' + result.errors[0].message);
  const edit = new MagicString(code);
  const exports = new Map<string, string>();
  for (const node of result.program.body) {
    if (node.type === 'ExportDefaultDeclaration') {
      const value = node.declaration;
      if (value.type === 'Identifier') exports.set(value.name, 'default');
      else if (
        (value.type === 'FunctionDeclaration' || value.type === 'ClassDeclaration') && value.id
      ) exports.set(value.id.name, 'default');
      else if (value.type !== 'TSInterfaceDeclaration') {
        let local = '__fresh_default';
        while (code.includes(local)) local += '_';
        edit.overwrite(node.start, value.start, `const ${local} = `);
        // A declaration can be followed by another statement on the same line.
        if (code[node.end - 1] !== ';') edit.appendLeft(node.end, ';');
        edit.append(`\nexport default ${local};`);
        exports.set(local, 'default');
      }
    } else if (node.type === 'ExportNamedDeclaration' && node.exportKind !== 'type') {
      if (node.source) throw new TypeError('Island re-exports must be declared locally: ' + id);
      const decl = node.declaration;
      if ((decl?.type === 'FunctionDeclaration' || decl?.type === 'ClassDeclaration') && decl.id) {
        exports.set(decl.id.name, decl.id.name);
      }
      if (decl?.type === 'VariableDeclaration') {
        for (const variable of decl.declarations) {
          if (variable.id.type === 'Identifier') exports.set(variable.id.name, variable.id.name);
        }
      }
      for (const item of node.specifiers) {
        if (item.exportKind === 'type') continue;
        if (item.local.type === 'Identifier' && item.exported.type === 'Identifier') {
          exports.set(item.local.name, item.exported.name);
        }
      }
    } else if (node.type === 'ExportAllDeclaration' && node.exportKind !== 'type') {
      throw new TypeError('Unsupported wildcard island export: ' + id);
    }
  }
  for (const [local, name] of exports) {
    const marker = JSON.stringify({ specifier, export: name });
    edit.append(
      `\nif (typeof ${local} === "function") ${local}.__FRESH_SERIALIZABLE_FUNCTION = ${marker};`,
    );
  }
  return {
    code: edit.toString(),
    map: edit.generateMap({ source: id, hires: 'boundary' }).toString(),
  };
}

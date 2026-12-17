import { quotedEnd } from '../variant-lexical.ts';
import { lineAt, type SourceScan } from './source-scan.ts';

/** One named binding of an import declaration. */
export interface ImportedName {
  readonly name: string;
  readonly local: string;
  readonly type: boolean;
}

/** A static import declaration at module level. */
export interface ImportDeclaration {
  readonly start: number;
  readonly end: number;
  readonly module: string;
  readonly quote: string;
  readonly semicolon: boolean;
  readonly type: boolean;
  /** Whether the clause holds only a brace list this module can rewrite. */
  readonly named: boolean;
  readonly namespace?: string;
  readonly defaultName?: string;
  readonly names: readonly ImportedName[];
}

/** A module specifier in any import, re-export or dynamic import position. */
export interface ModuleReference {
  readonly module: string;
  readonly start: number;
  readonly end: number;
}

/** Escape a name for a regular expression. */
export function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Offsets where a binding is referenced; property accesses on other objects are excluded. */
export function bindingOffsets(code: string, name: string): number[] {
  const pattern = new RegExp(`(?<![\\w$]|(?<!\\.\\.)\\.\\s*)${escapePattern(name)}(?![\\w$])`, 'g');
  return Array.from(code.matchAll(pattern), (match) => match.index);
}

/** Read every static import declaration from scanned code. */
export function readImports(scan: SourceScan): ImportDeclaration[] {
  const imports: ImportDeclaration[] = [];
  const pattern = /(?<![\w$.])import\s+(type\s+(?!from\b))?([^'"`();]*?)\bfrom\s*(?=['"])/g;
  for (const match of scan.code.matchAll(pattern)) {
    const start = match.index;
    const quoteStart = start + match[0].length;
    const close = quotedEnd(scan.source, quoteStart);
    const semicolon = /^[ \t]*;/.exec(scan.code.slice(close, close + 32));
    const clause = match[2];
    const braces = /\{([^}]*)\}/.exec(clause);
    const rest = clause.replace(/\{[^}]*\}/, '').replaceAll(',', ' ').trim();
    const namespace = /\*\s*as\s+([\w$]+)/.exec(rest)?.[1];
    imports.push({
      start,
      end: close + (semicolon?.[0].length ?? 0),
      module: scan.source.slice(quoteStart + 1, close - 1),
      quote: scan.source[quoteStart],
      semicolon: semicolon !== null,
      type: match[1] !== undefined,
      named: braces !== null && rest === '',
      namespace,
      defaultName: namespace ? undefined : rest || undefined,
      names: (braces?.[1] ?? '').split(',').map((item) => item.trim()).filter(Boolean).map(
        (item) => {
          const type = /^type\s+(?!as\b)/.test(item);
          const parts = item.replace(/^type\s+(?!as\b)/, '').split(/\s+as\s+/);
          return { name: parts[0], local: parts[1] ?? parts[0], type };
        },
      ),
    });
  }
  return imports;
}

/** Read every module specifier, including re-exports, side effects and dynamic imports. */
export function readModuleReferences(scan: SourceScan): ModuleReference[] {
  const references: ModuleReference[] = [];
  for (
    const match of scan.code.matchAll(/(?<![\w$.])(?:from|import)\s*(?:\(\s*)?(?=['"])/g)
  ) {
    const start = match.index + match[0].length;
    const end = quotedEnd(scan.source, start);
    references.push({ module: scan.source.slice(start + 1, end - 1), start, end });
  }
  return references;
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly seq: number;
}

interface Change {
  readonly names: ImportedName[];
  readonly added: Map<string, ImportedName[]>;
}

/** Collect non-overlapping source edits and import changes for one module. */
export class ModuleEdits {
  readonly imports: readonly ImportDeclaration[];
  readonly diagnostics: string[] = [];
  readonly #edits: Edit[] = [];
  readonly #changes = new Map<ImportDeclaration, Change>();

  constructor(readonly scan: SourceScan) {
    this.imports = readImports(scan);
  }

  /** Report code that needs a manual change, with its exact line. */
  report(offset: number, message: string): void {
    this.diagnostics.push(`${lineAt(this.scan.source, offset)}: ${message}`);
  }

  replace(start: number, end: number, text: string): void {
    this.#edits.push({ start, end, text, seq: this.#edits.length });
  }

  #change(declaration: ImportDeclaration): Change {
    let change = this.#changes.get(declaration);
    if (!change) {
      change = { names: [...declaration.names], added: new Map() };
      this.#changes.set(declaration, change);
    }
    return change;
  }

  removeImport(declaration: ImportDeclaration, name: ImportedName): void {
    const { names } = this.#change(declaration);
    names.splice(names.indexOf(name), 1);
  }

  /** Add a binding next to the declaration it replaces, or extend an existing import. */
  addImport(origin: ImportDeclaration, module: string, name: ImportedName): void {
    const target = this.imports.find((item) =>
      item.module === module && item.named && (name.type || !item.type)
    );
    const { names, added } = this.#change(target ?? origin);
    const list = target ? names : added.get(module) ?? [];
    if (!target) added.set(module, list);
    if (!list.some((item) => item.local === name.local)) list.push(name);
  }

  /**
   * Pick a local name for a new type import. An existing import of the same type is reused, and
   * any other use of the name gets a prefix so the import cannot shadow it.
   */
  localName(module: string, name: string, prefix: string): { local: string; exists: boolean } {
    for (const item of this.imports) {
      if (item.module !== module) continue;
      const found = item.names.find((entry) => entry.name === name);
      if (found) return { local: found.local, exists: true };
    }
    let local = name;
    while (bindingOffsets(this.scan.code, local).length) {
      local = local === name ? prefix + name : local + '_';
    }
    return { local, exists: false };
  }

  /** Apply every collected edit. The source is returned unchanged when there are none. */
  apply(): string {
    const { source, code } = this.scan;
    for (const [declaration, change] of this.#changes) {
      const clauseEnd = code.lastIndexOf('from', declaration.end);
      if (source.slice(declaration.start, clauseEnd) !== code.slice(declaration.start, clauseEnd)) {
        this.report(
          declaration.start,
          `move the comment out of the '${declaration.module}' import, then run the migration again.`,
        );
        continue;
      }
      const statements = renderPrimary(declaration, change.names);
      for (const [module, names] of change.added) {
        statements.push(render(module, names, declaration));
      }
      let { end } = declaration;
      if (!statements.length) {
        end += /^[ \t]*\r?\n/.exec(source.slice(end, end + 64))?.[0].length ?? 0;
      }
      const newline = source.includes('\r\n') ? '\r\n' : '\n';
      this.replace(declaration.start, end, statements.join(newline));
    }
    const ordered = [...this.#edits].sort(
      (left, right) => right.start - left.start || right.end - left.end || right.seq - left.seq,
    );
    let content = source;
    let lastStart = content.length;
    for (const edit of ordered) {
      if (edit.end > lastStart) {
        throw new Error(`Overlapping source edit at ${edit.start}..${edit.end}`);
      }
      content = content.slice(0, edit.start) + edit.text + content.slice(edit.end);
      lastStart = edit.start;
    }
    return content;
  }
}

function renderPrimary(declaration: ImportDeclaration, names: readonly ImportedName[]): string[] {
  const { module, quote, semicolon, type, defaultName, namespace } = declaration;
  const suffix = ` from ${quote}${module}${quote}${semicolon ? ';' : ''}`;
  if (!defaultName && !namespace) {
    return names.length ? [render(module, names, declaration)] : [];
  }
  const typeKeyword = type ? 'type ' : '';
  if (defaultName && namespace) {
    return [`import ${typeKeyword}${defaultName}, * as ${namespace}${suffix}`];
  }
  if (defaultName && names.length) {
    if (type) {
      return [
        `import type ${defaultName}${suffix}`,
        render(module, names, declaration),
      ];
    }
    const list = names.map((item) =>
      (item.type ? 'type ' : '') +
      (item.name === item.local ? item.name : `${item.name} as ${item.local}`)
    );
    return [`import ${defaultName}, { ${list.join(', ')} }${suffix}`];
  }
  if (defaultName) return [`import ${typeKeyword}${defaultName}${suffix}`];
  return [`import ${typeKeyword}* as ${namespace}${suffix}`];
}

function render(
  module: string,
  names: readonly ImportedName[],
  { quote, semicolon, type }: ImportDeclaration,
): string {
  const allTypes = type || names.every((item) => item.type);
  const list = names.map((item) =>
    (item.type && !allTypes ? 'type ' : '') +
    (item.name === item.local ? item.name : `${item.name} as ${item.local}`)
  );
  return `import ${allTypes ? 'type ' : ''}{ ${list.join(', ')} } from ${quote}${module}${quote}${
    semicolon ? ';' : ''
  }`;
}

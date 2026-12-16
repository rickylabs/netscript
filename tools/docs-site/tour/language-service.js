const active = '/example.tsx';
export function compileSnippets(ts, { files, imports, context }, html) {
  let version = 0;
  const roots = Object.keys(files).filter((name) => name.startsWith('/lib.'));
  const options = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    jsx: ts.JsxEmit.Preserve,
    strict: true,
    skipLibCheck: true,
    noLib: true,
    noEmit: true,
  };
  const service = ts.createLanguageService({
    getCompilationSettings: () => options,
    getScriptFileNames: () => [...roots, active],
    getScriptVersion: (name) => name === active ? String(version) : '0',
    getScriptSnapshot: (name) =>
      files[name] === undefined ? undefined : ts.ScriptSnapshot.fromString(files[name]),
    getCurrentDirectory: () => '/',
    getDefaultLibFileName: () => '/lib.es5.d.ts',
    fileExists: (name) => Object.hasOwn(files, name),
    readFile: (name) => files[name],
    resolveModuleNames: (names, from) =>
      names.map((key) => {
        const resolvedFileName = imports[from]?.[key];
        if (!resolvedFileName) return;
        return {
          resolvedFileName,
          extension: resolvedFileName.endsWith('.d.mts') ? ts.Extension.Dmts : ts.Extension.Dts,
        };
      }),
  });
  const modules = Object.fromEntries(Array.from(
    html.matchAll(/<div data-file="([^"]+)">\s*<pre[^>]*>([\s\S]*?)<\/pre>/g),
    (m) => [
      m[1],
      m[2].replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll(
        '&amp;',
        '&',
      ),
    ],
  ));
  const deps = {
    'key.ts': ['contract.ts'],
    'local.ts': ['contract.ts'],
    'http.ts': ['contract.ts'],
    'loop.ts': ['tool.ts'],
    'agent.ts': ['tool.ts'],
    'main.ts': ['orders.ts'],
    'Factory': ['orders.ts'],
    'queries.ts': ['contract.ts', 'sdk.ts'],
    'webhook.ts': ['job.ts'],
  };
  // Tabs are excerpts. Resolve the imports each excerpt supplies before adding
  // the shared application context so a complete tab still checks verbatim.
  const parse = (source) =>
    ts.createSourceFile(active, source, ts.ScriptTarget.ESNext, false, ts.ScriptKind.TSX);
  const base = parse(context);
  const named = (statement) =>
    ts.isImportDeclaration(statement) &&
      statement.importClause?.namedBindings &&
      ts.isNamedImports(statement.importClause.namedBindings)
      ? statement.importClause.namedBindings.elements
      : undefined;
  function contextFor(source) {
    const provided = new Set();
    for (const stmt of parse(source).statements) {
      for (const spec of named(stmt) ?? []) provided.add(spec.name.text);
      if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) provided.add(decl.name.text);
      }
    }
    const lines = [];
    for (const stmt of base.statements) {
      const specs = named(stmt);
      if (specs) {
        const keep = specs.filter((spec) => !provided.has(spec.name.text));
        if (keep.length) {
          const names = keep.map((spec) => spec.getText(base)).join(', ');
          const keyword = stmt.importClause.isTypeOnly ? 'import type' : 'import';
          lines.push(
            keyword + ' { ' + names + ' } from ' + stmt.moduleSpecifier.getText(base) + ';',
          );
        }
      } else if (
        !ts.isVariableStatement(stmt) ||
        !stmt.declarationList.declarations.every((d) => provided.has(d.name.text))
      ) {
        lines.push(stmt.getText(base));
      }
    }
    return lines.join('\n');
  }
  const result = {};
  const issues = [];
  for (const [name, source] of Object.entries(modules)) {
    if (['Workspace', 'Aspire', 'MCP tools', 'Quickstart'].includes(name)) continue;
    const dependencies = (deps[name] ?? []).map((k) => modules[k]).join('\n');
    const original = dependencies + '\n' + source;
    const prelude = contextFor(original);
    const prefix = prelude + '\n' + dependencies + '\n';
    files[active] = prefix + source;
    version++;
    const diagnostics = [
      ...service.getSyntacticDiagnostics(active),
      ...service.getSemanticDiagnostics(active),
    ];
    for (const d of diagnostics) {
      if (d.start >= prelude.length) {
        issues.push(
          name + ' TS' + d.code + ' ' +
            ts.flattenDiagnosticMessageText(d.messageText, ' ').slice(0, 220),
        );
      }
    }
    const ast = service.getProgram().getSourceFile(active);
    const tokens = [];
    const visit = (node) => {
      if (node.end <= prefix.length) return;
      const children = node.getChildren(ast);
      if (children.length) {
        children.forEach(visit);
        return;
      }
      const k = ts.SyntaxKind, kind = node.kind;
      const start = node.getStart(ast);
      const lexeme = node.getText(ast);
      let tag = '', hint, doc;
      if (ts.isIdentifier(node)) {
        const parent = node.parent;
        const prop = ts.isPropertyAssignment(parent) && parent.name === node;
        const call = (ts.isCallExpression(parent) && parent.expression === node) ||
          (ts.isPropertyAccessExpression(parent) && parent.name === node &&
            ts.isCallExpression(parent.parent) && parent.parent.expression === parent);
        const quick = service.getQuickInfoAtPosition(active, start);
        const parts = quick?.displayParts ?? [];
        const signature = ts.displayPartsToString(parts);
        tag = call
          ? 'fn'
          : prop
          ? 'key'
          : /^[A-Z]/.test(lexeme)
          ? 'type'
          : quick?.kind === 'parameter'
          ? 'param'
          : 'id';
        if (signature && !/: any$|^any$/.test(signature) && !signature.includes('/packages/')) {
          hint = signature;
          doc = ts.displayPartsToString(quick.documentation).split(/\n\s*\n|@example/)[0].trim()
            .slice(0, 280);
        }
      } else if (kind === k.StringLiteral || ts.isTemplateLiteralToken(node)) tag = 'string';
      else if (
        kind === k.NumericLiteral || [k.TrueKeyword, k.FalseKeyword, k.NullKeyword].includes(kind)
      ) tag = 'literal';
      else if (kind >= k.FirstKeyword && kind <= k.LastKeyword) tag = 'kw';
      if (tag) {
        const t = [start - prefix.length, lexeme.length, tag];
        if (hint) t.push(hint);
        if (doc) t.push(doc);
        tokens.push(t);
      }
    };
    visit(ast);
    result[name] = { length: source.length, tokens };
  }
  if (issues.length) throw Error(issues.join('\n'));
  return result;
}

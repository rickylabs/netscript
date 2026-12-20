import { assertEquals } from 'jsr:@std/assert@^1';
import { scanHardcodedPackageVersions } from './check-hardcoded-package-versions.ts';

async function fixtureWithFile(relativePath: string, content: string): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-hardcoded-ver-' });
  const fullPath = `${root}/${relativePath}`;
  await Deno.mkdir(fullPath.slice(0, fullPath.lastIndexOf('/')), { recursive: true });
  await Deno.writeTextFile(fullPath, content);
  return root;
}

Deno.test('flags hardcoded versions on NetScript MCP client, host, and app identity objects', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/connector.ts',
    [
      "const raw = defaults.clientInfo ?? { name: 'netscript-ai', version: '0.0.10' };",
      'const ts = createMCPClient({',
      '  transport: { type: "http", url },',
      "  name: 'netscript-ai',",
      "  version: '0.0.1',",
      '});',
      "const app = new App({ name: 'netscript-a2ui-mcp-app', version: '0.0.12' }, {});",
      "const host = new AppBridge(null, cur.hostInfo ?? { name: 'netscript-fresh-ui', version: '1.0.0' }, {});",
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(result.findings.length, 4);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 1, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 5, rule: 'netscript-identity-version', version: '0.0.1' },
        { line: 7, rule: 'netscript-identity-version', version: '0.0.12' },
        { line: 8, rule: 'netscript-identity-version', version: '1.0.0' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('flags fixed versions inside embedded template literals and accepts interpolated generated constants', async () => {
  const staleRoot = await fixtureWithFile(
    'plugins/notifications/frontend/inspector-html.ts',
    [
      'const html = `<!doctype html>',
      "<p>Don't touch</p>",
      '<script>',
      '  sendMcpRequest("ui/initialize", {',
      "    appInfo: { name: 'netscript-notifications-inspector', version: '0.0.11' },",
      '  });',
      '</script>`;',
      '',
    ].join('\n'),
  );
  const dynamicRoot = await fixtureWithFile(
    'plugins/notifications/frontend/inspector-html.ts',
    [
      "import { PLUGIN_PACKAGE_VERSION } from '../src/package-metadata.generated.ts';",
      'const html = `<!doctype html>',
      "<p>Don't touch</p>",
      '<script>',
      '  sendMcpRequest("ui/initialize", {',
      "    appInfo: { name: 'netscript-notifications-inspector', version: '${PLUGIN_PACKAGE_VERSION}' },",
      '  });',
      '</script>`;',
      '',
    ].join('\n'),
  );
  try {
    const stale = await scanHardcodedPackageVersions(['plugins'], staleRoot);
    assertEquals(stale.findings.length, 1);
    assertEquals(stale.findings[0]?.line, 5);
    assertEquals(stale.findings[0]?.rule, 'netscript-identity-version');
    assertEquals(stale.findings[0]?.version, '0.0.11');

    const dynamic = await scanHardcodedPackageVersions(['plugins'], dynamicRoot);
    assertEquals(dynamic.findings, []);
  } finally {
    await Deno.remove(staleRoot, { recursive: true });
    await Deno.remove(dynamicRoot, { recursive: true });
  }
});

Deno.test('flags MCP info objects with non-netscript names, local constant indirection, and direct 0.0.x version properties', async () => {
  const root = await fixtureWithFile(
    'packages/fresh-ui/src/frame.tsx',
    [
      "const HARDCODED = '0.0.12';",
      'const regexWithQuote = /[^\'"]+/;',
      "const info = options.hostInfo ?? { name: 'custom-host', version: '1.0.0' };",
      "const indirect = { name: 'netscript-custom', version: HARDCODED };",
      "const bare = { label: 'x', version: '0.0.9' };",
      "const jsx = <p>Can't fail</p>;",
      "const afterJsx = { name: '@netscript/mcp', version: '0.1.0' };",
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 3, rule: 'mcp-info-fixed-version', version: '1.0.0' },
        { line: 4, rule: 'netscript-identity-version', version: '0.0.12' },
        { line: 5, rule: 'fixed-netscript-version-property', version: '0.0.9' },
        { line: 7, rule: 'netscript-identity-version', version: '0.1.0' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('passes when versions come from imported generated metadata, comments, scaffold templates, or unpublished packages', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-hardcoded-ver-ok-' });
  try {
    await Deno.mkdir(`${root}/packages/ai/src`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/packages/ai/src/package-metadata.generated.ts`,
      "export const AI_PACKAGE_VERSION: string = '0.0.12';\n",
    );
    await Deno.writeTextFile(
      `${root}/packages/ai/src/client.ts`,
      [
        "import { AI_PACKAGE_VERSION } from './package-metadata.generated.ts';",
        "// Example comment: { name: 'netscript-ai', version: '0.0.10' }",
        "export const clientInfo = { name: 'netscript-ai', version: AI_PACKAGE_VERSION };",
        "export const userScaffold = { name: 'my-app', version: '0.0.0' };",
        "export const openApi = { title: 'Users API', version: '1.0.0' };",
        '',
      ].join('\n'),
    );
    // Unpublished package (`"publish": false`) is skipped.
    await Deno.mkdir(`${root}/packages/bench/src`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/packages/bench/deno.json`,
      JSON.stringify({ name: '@netscript/bench', version: '0.0.12', publish: false }),
    );
    await Deno.writeTextFile(
      `${root}/packages/bench/src/cli.ts`,
      "export const info = { name: 'netscript-bench', version: '0.0.1' };\n",
    );

    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(result.scannedFiles, 1);
    assertEquals(result.findings, []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('honors reasoned inline allowances and rejects empty allowance markers', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/allowed.ts',
    [
      "export const ok = { name: 'netscript-ai', version: '0.0.1' }; // package-version-literal-ok: deliberate wire fixture",
      "export const bad = { name: 'netscript-ai', version: '0.0.1' }; // package-version-literal-ok:",
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(result.allowances, [{
      path: 'packages/ai/src/allowed.ts',
      line: 1,
      reason: 'deliberate wire fixture',
    }]);
    assertEquals(result.findings.length, 1);
    assertEquals(result.findings[0]?.line, 2);
    assertEquals(result.findings[0]?.rule, 'empty-allowance');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('unwraps parentheses, type assertions, satisfies, and wrapped local constants', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/wrapped.ts',
    [
      "const WRAPPED_LOCAL = ('0.0.10' as string);",
      "const a = { name: 'netscript-ai', version: ('0.0.10') };",
      "const b = { name: 'netscript-ai', version: '0.0.11' as string };",
      "const c = { name: 'netscript-ai', version: ('0.0.12' as const) satisfies string };",
      "const d = { name: 'netscript-ai', version: <string>'0.0.13' };",
      "const e = { name: 'netscript-ai', version: WRAPPED_LOCAL };",
      "const f = { label: 'x', version: (('0.0.9' as unknown as string)!) };",
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 2, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 3, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 4, rule: 'netscript-identity-version', version: '0.0.12' },
        { line: 5, rule: 'netscript-identity-version', version: '0.0.13' },
        { line: 6, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 7, rule: 'fixed-netscript-version-property', version: '0.0.9' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('flags local constants interpolated into embedded HTML/JS templates while allowing generated imports', async () => {
  const localConstRoot = await fixtureWithFile(
    'plugins/notifications/frontend/inspector-html.ts',
    [
      "const PLUGIN_PACKAGE_VERSION = '0.0.10';",
      'export function renderInspectorHtml(): string {',
      '  return `<!doctype html>',
      '<script>',
      '  sendMcpRequest("ui/initialize", {',
      "    appInfo: { name: 'netscript-notifications-inspector', version: '${PLUGIN_PACKAGE_VERSION}' },",
      '  });',
      '  sendMcpRequest("ui/ping", {',
      '    appInfo: { name: "netscript-notifications-inspector", version: ${JSON.stringify(HOISTED_VERSION)} },',
      '  });',
      '</script>`;',
      '}',
      "const HOISTED_VERSION = ('0.0.11' as const);",
      '',
    ].join('\n'),
  );
  const importedRoot = await fixtureWithFile(
    'plugins/notifications/frontend/inspector-html.ts',
    [
      "import { PLUGIN_PACKAGE_VERSION } from '../src/package-metadata.generated.ts';",
      'export function renderInspectorHtml(): string {',
      '  return `<!doctype html>',
      '<script>',
      '  sendMcpRequest("ui/initialize", {',
      "    appInfo: { name: 'netscript-notifications-inspector', version: '${PLUGIN_PACKAGE_VERSION}' },",
      '  });',
      '  sendMcpRequest("ui/ping", {',
      '    appInfo: { name: "netscript-notifications-inspector", version: ${JSON.stringify(PLUGIN_PACKAGE_VERSION)} },',
      '  });',
      '</script>`;',
      '}',
      '',
    ].join('\n'),
  );
  try {
    const stale = await scanHardcodedPackageVersions(['plugins'], localConstRoot);
    assertEquals(
      stale.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 6, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 9, rule: 'netscript-identity-version', version: '0.0.11' },
      ],
    );

    const dynamic = await scanHardcodedPackageVersions(['plugins'], importedRoot);
    assertEquals(dynamic.findings, []);
  } finally {
    await Deno.remove(localConstRoot, { recursive: true });
    await Deno.remove(importedRoot, { recursive: true });
  }
});

Deno.test('scans published src/testing modules from deno.json publish surface while excluding test files', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-hardcoded-ver-pub-' });
  try {
    await Deno.mkdir(`${root}/packages/ai/src/testing`, { recursive: true });
    await Deno.mkdir(`${root}/packages/ai/tests`, { recursive: true });
    await Deno.mkdir(`${root}/packages/ai/scripts`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/packages/ai/deno.json`,
      JSON.stringify({
        name: '@netscript/ai',
        version: '0.0.12',
        exports: {
          '.': './mod.ts',
          './testing': './src/testing/mod.ts',
        },
        publish: {
          include: ['mod.ts', 'src/**/*.ts', 'deno.json'],
          exclude: ['tests/', '**/*_test.ts', '**/*.test.ts'],
        },
      }),
    );
    await Deno.writeTextFile(
      `${root}/packages/ai/src/testing/mod.ts`,
      "export const clientInfo = { name: 'netscript-ai', version: '0.0.10' };\n",
    );
    await Deno.writeTextFile(
      `${root}/packages/ai/tests/helper.ts`,
      "export const clientInfo = { name: 'netscript-ai', version: '0.0.10' };\n",
    );
    await Deno.writeTextFile(
      `${root}/packages/ai/src/testing/mod_test.ts`,
      "export const clientInfo = { name: 'netscript-ai', version: '0.0.10' };\n",
    );
    await Deno.writeTextFile(
      `${root}/packages/ai/scripts/dev.ts`,
      "export const clientInfo = { name: 'netscript-ai', version: '0.0.10' };\n",
    );

    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(result.scannedFiles, 1);
    assertEquals(result.findings.length, 1);
    assertEquals(result.findings[0]?.path, 'packages/ai/src/testing/mod.ts');
    assertEquals(result.findings[0]?.line, 1);
    assertEquals(result.findings[0]?.rule, 'netscript-identity-version');
    assertEquals(result.findings[0]?.version, '0.0.10');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('handles same-line JSX apostrophes, JSX prop objects, ternaries, and same-line HTML prose before script', async () => {
  const tsxRoot = await fixtureWithFile(
    'packages/fresh-ui/src/same-line.tsx',
    [
      "const view = <p>Don't use {JSON.stringify({ name: 'netscript-ai', version: '0.0.10' })}</p>;",
      "const hostEl = <McpAppFrame title=\"Don't break\" hostInfo={{ name: 'custom-host', version: '1.0.0' }} />;",
      "const tern = cond ? fn({ name: 'netscript-ai', version: '0.0.11' }) : { name: 'netscript-ai', version: '0.0.12' };",
      "const ternFn = cond ? ({ name: 'netscript-ai', version: '0.0.13' }) : () => 1;",
      '',
    ].join('\n'),
  );
  const htmlRoot = await fixtureWithFile(
    'plugins/notifications/frontend/same-line-html.ts',
    [
      "const html = `<p>Don't</p><script>appInfo: { name: 'netscript-notifications-inspector', version: '0.0.11' }</script>`;",
      '',
    ].join('\n'),
  );
  try {
    const tsxResult = await scanHardcodedPackageVersions(['packages'], tsxRoot);
    assertEquals(
      tsxResult.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 1, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 2, rule: 'mcp-info-fixed-version', version: '1.0.0' },
        { line: 3, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 4, rule: 'netscript-identity-version', version: '0.0.13' },
      ],
    );

    const htmlResult = await scanHardcodedPackageVersions(['plugins'], htmlRoot);
    assertEquals(htmlResult.findings.length, 1);
    assertEquals(htmlResult.findings[0]?.line, 1);
    assertEquals(htmlResult.findings[0]?.rule, 'netscript-identity-version');
    assertEquals(htmlResult.findings[0]?.version, '0.0.11');
  } finally {
    await Deno.remove(tsxRoot, { recursive: true });
    await Deno.remove(htmlRoot, { recursive: true });
  }
});

Deno.test('does not false-flag lexically shadowed constants or type-only declarations', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/scopes-and-types.ts',
    [
      "type Info = { name: 'netscript-ai', version: '0.0.10' };",
      'type InfoNoSemi = {',
      "  name: 'netscript-ai';",
      "  version: '0.0.10';",
      '}',
      'interface ServerMeta {',
      "  name: 'netscript-ai';",
      "  version: '0.0.10';",
      '}',
      "declare const declaredInfo: { name: 'netscript-ai'; version: '0.0.10' };",
      "const annotated: { name: 'netscript-ai'; version: '0.0.10' } = getDynamic();",
      "const asserted = getDynamic() as { name: 'netscript-ai'; version: '0.0.10' };",
      "function a() { const version = '0.0.10'; return version; }",
      "function b(version: string) { return { name: 'netscript-ai', version }; }",
      "const MODULE_VER = '0.0.10';",
      "const arrow = (MODULE_VER: string) => ({ name: 'netscript-ai', version: MODULE_VER });",
      "const singleArrow = MODULE_VER => ({ name: 'netscript-ai', version: MODULE_VER });",
      "function destructured({ MODULE_VER }: { MODULE_VER: string }) { return { name: 'netscript-ai', version: MODULE_VER }; }",
      'class Box {',
      "  build(MODULE_VER: string) { return { name: 'netscript-ai', version: MODULE_VER }; }",
      '}',
      "export const realLeak = { name: 'netscript-ai', version: MODULE_VER };",
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(result.findings.length, 1);
    assertEquals(result.findings[0]?.line, 22);
    assertEquals(result.findings[0]?.rule, 'netscript-identity-version');
    assertEquals(result.findings[0]?.version, '0.0.10');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('flags whole-object prefix assertions, computed keys, and per-field fallback defaults while passing dynamic controls', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/pass2-regressions.ts',
    [
      "import { AI_PACKAGE_VERSION } from '../package-metadata.generated.ts';",
      "const VER_KEY = 'version';",
      "const a = defaults.clientInfo ?? <const>{ name: 'netscript-ai', version: '0.0.10' };",
      "const b = defaults.clientInfo ?? <{ name: string; version: string }>{ name: 'netscript-ai', version: '0.0.11' };",
      "const c = defaults.clientInfo ?? <{ name: 'netscript-ai'; version: '0.0.10' }>getDynamic();",
      "const d = { name: 'netscript-ai', ['version']: '0.0.12' };",
      "const e = { ['name']: 'netscript-ai', [VER_KEY]: '0.0.13' };",
      "const f = { name: 'netscript-ai', ['version']: AI_PACKAGE_VERSION };",
      "const clientInfo = { name: defaults.clientInfo?.name ?? 'netscript-ai', version: defaults.clientInfo?.version ?? '0.0.14' };",
      "const hostInfo = { name: defaults.hostInfo?.name ?? 'custom', version: defaults.hostInfo?.version || '1.0.0' };",
      "const dynamicFallback = { name: defaults.clientInfo?.name ?? 'netscript-ai', version: defaults.clientInfo?.version ?? AI_PACKAGE_VERSION };",
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 3, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 4, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 6, rule: 'netscript-identity-version', version: '0.0.12' },
        { line: 7, rule: 'netscript-identity-version', version: '0.0.13' },
        { line: 9, rule: 'netscript-identity-version', version: '0.0.14' },
        { line: 10, rule: 'mcp-info-fixed-version', version: '1.0.0' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('resolves closures over later local constants, respects later dynamic local shadows, and skips arrow/function return types', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/testing/closure-scopes.ts',
    [
      "const version = '0.0.10';",
      'export function buildStaticLeak(): { name: string; version: string } {',
      "  const make = () => ({ name: 'netscript-ai', version });",
      "  const version = '0.0.11';",
      '  return make();',
      '}',
      'export function buildDynamicShadow(): { name: string; version: string } {',
      "  const make = () => ({ name: 'netscript-ai', version });",
      '  const version = getVersion();',
      '  return make();',
      '}',
      "const getInfo = (input: Info): { name: 'netscript-ai', version: '0.0.10' } => input;",
      "function getFnInfo(input: Info): { name: 'netscript-ai'; version: '0.0.10' } { return input; }",
      "function getUnionInfo(input: Info): Info | { name: 'netscript-ai'; version: '0.0.10' } { return input; }",
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(result.findings.length, 1);
    assertEquals(result.findings[0]?.line, 3);
    assertEquals(result.findings[0]?.rule, 'netscript-identity-version');
    assertEquals(result.findings[0]?.version, '0.0.11');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('scans explicit deno.json exports even when no publish object is declared', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-hardcoded-ver-exports-' });
  try {
    await Deno.mkdir(`${root}/packages/ai/fixtures`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/packages/ai/deno.json`,
      JSON.stringify({
        name: '@netscript/ai',
        version: '0.0.12',
        exports: {
          './fixture': './fixtures/helper.ts',
        },
      }),
    );
    await Deno.writeTextFile(
      `${root}/packages/ai/fixtures/helper.ts`,
      "export const clientInfo = { name: 'netscript-ai', version: '0.0.10' };\n",
    );
    await Deno.writeTextFile(
      `${root}/packages/ai/fixtures/internal.ts`,
      "export const clientInfo = { name: 'netscript-ai', version: '0.0.10' };\n",
    );

    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(result.scannedFiles, 1);
    assertEquals(result.findings.length, 1);
    assertEquals(result.findings[0]?.path, 'packages/ai/fixtures/helper.ts');
    assertEquals(result.findings[0]?.line, 1);
    assertEquals(result.findings[0]?.version, '0.0.10');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('flags extracted fallback constants and branch-level type assertions while passing generated controls', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/pass3-regressions.ts',
    [
      "import { AI_PACKAGE_VERSION } from '../package-metadata.generated.ts';",
      'export function leakingVariants(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      "  const version = defaults.clientInfo?.version ?? '0.0.10';",
      "  const extracted = { name: defaults.clientInfo?.name ?? 'netscript-ai', version };",
      '  const nullishAsserted = {',
      "    name: defaults.clientInfo?.name ?? 'netscript-ai',",
      "    version: defaults.clientInfo?.version as string | undefined ?? '0.0.11',",
      '  };',
      '  const ternaryAsserted = {',
      "    name: defaults.clientInfo?.name ?? 'netscript-ai',",
      "    version: defaults.clientInfo ? defaults.clientInfo.version as string : '0.0.12',",
      '  };',
      '  return [extracted, nullishAsserted, ternaryAsserted];',
      '}',
      'export function dynamicControls(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  const version = defaults.clientInfo?.version ?? AI_PACKAGE_VERSION;',
      "  const extracted = { name: defaults.clientInfo?.name ?? 'netscript-ai', version };",
      '  const nullishAsserted = {',
      "    name: defaults.clientInfo?.name ?? 'netscript-ai',",
      '    version: defaults.clientInfo?.version as string | undefined ?? AI_PACKAGE_VERSION,',
      '  };',
      '  const ternaryAsserted = {',
      "    name: defaults.clientInfo?.name ?? 'netscript-ai',",
      '    version: defaults.clientInfo ? defaults.clientInfo.version as string : AI_PACKAGE_VERSION,',
      '  };',
      '  return [extracted, nullishAsserted, ternaryAsserted];',
      '}',
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 4, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 7, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 11, rule: 'netscript-identity-version', version: '0.0.12' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('flags destructured defaults, template-interpolated fallbacks, parameter defaults, and let fallbacks while passing generated controls', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/pass4-regressions.ts',
    [
      "import { AI_PACKAGE_VERSION } from '../package-metadata.generated.ts';",
      'export function leakingVariants(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      "  const { version = '0.0.10' } = defaults.clientInfo ?? {};",
      "  const destructured = { name: defaults.clientInfo?.name ?? 'netscript-ai', version };",
      "  const extracted = defaults.clientInfo?.version ?? '0.0.11';",
      "  const interpolated = { name: defaults.clientInfo?.name ?? 'netscript-ai', version: `${extracted}` };",
      "  const concatenated = { name: defaults.clientInfo?.name ?? 'netscript-ai', version: '' + extracted };",
      "  const fromParam = (ver = '0.0.12') => ({ name: 'netscript-ai', version: ver });",
      '  let assigned = defaults.clientInfo?.version;',
      "  if (!assigned) assigned = '0.0.13';",
      "  const fromLet = { name: 'netscript-ai', version: assigned };",
      '  return [destructured, interpolated, concatenated, fromParam(), fromLet];',
      '}',
      'export function dynamicControls(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  const { version = AI_PACKAGE_VERSION } = defaults.clientInfo ?? {};',
      "  const destructured = { name: defaults.clientInfo?.name ?? 'netscript-ai', version };",
      '  const extracted = defaults.clientInfo?.version ?? AI_PACKAGE_VERSION;',
      "  const interpolated = { name: defaults.clientInfo?.name ?? 'netscript-ai', version: `${extracted}` };",
      "  const concatenated = { name: defaults.clientInfo?.name ?? 'netscript-ai', version: '' + extracted };",
      "  const fromParam = (ver = AI_PACKAGE_VERSION) => ({ name: 'netscript-ai', version: ver });",
      '  let assigned = defaults.clientInfo?.version;',
      '  if (!assigned) assigned = AI_PACKAGE_VERSION;',
      "  const fromLet = { name: 'netscript-ai', version: assigned };",
      '  return [destructured, interpolated, concatenated, fromParam(), fromLet];',
      '}',
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 4, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 6, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 7, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 8, rule: 'netscript-identity-version', version: '0.0.12' },
        { line: 11, rule: 'netscript-identity-version', version: '0.0.13' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('flags closures over later fallback assignments and trimmed padded literals while passing generated controls', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/pass5-regressions.ts',
    [
      "import { AI_PACKAGE_VERSION } from '../package-metadata.generated.ts';",
      'export function leakingClosureAssign(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      "  version ??= '0.0.10';",
      '  return makeInfo();',
      '}',
      'export function leakingIfAssign(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      "  if (!version) { version = '0.0.11'; }",
      '  return makeInfo();',
      '}',
      'export function leakingTrimmed(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      "  const version = (defaults.clientInfo?.version ?? ' 0.0.12 ').trim();",
      "  return { name: defaults.clientInfo?.name ?? 'netscript-ai', version };",
      '}',
      'export function dynamicControls(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  version ??= AI_PACKAGE_VERSION;',
      '  const trimmed = (defaults.clientInfo?.version ?? AI_PACKAGE_VERSION).trim();',
      "  return [makeInfo(), { name: defaults.clientInfo?.name ?? 'netscript-ai', version: trimmed }];",
      '}',
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 4, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 10, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 16, rule: 'netscript-identity-version', version: '0.0.12' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('preserves exact values for later computed-key constants and resolves block-local fallback assignments while passing controls', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/pass6-regressions.ts',
    [
      "import { AI_PACKAGE_VERSION } from '../package-metadata.generated.ts';",
      'export function leakingComputedKeyAfterClosure() {',
      "  const makeInfo = () => ({ name: 'netscript-ai', [key]: '0.0.10' });",
      "  const key = 'version';",
      '  return makeInfo();',
      '}',
      'export function leakingBlockLocalFallback(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  if (!version) {',
      "    const fallback = '0.0.11';",
      '    version = fallback;',
      '  }',
      '  return makeInfo();',
      '}',
      'export function dynamicControls(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      "  const makeComputed = () => ({ name: 'netscript-ai', [key]: AI_PACKAGE_VERSION });",
      "  const key = 'version';",
      '  let version = defaults.clientInfo?.version;',
      "  const makeFallback = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  if (!version) {',
      '    const fallback = AI_PACKAGE_VERSION;',
      '    version = fallback;',
      '  }',
      '  if (defaults.clientInfo) {',
      "    const version = '0.0.12';",
      '    void version;',
      '  }',
      '  return [makeComputed(), makeFallback()];',
      '}',
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 3, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 9, rule: 'netscript-identity-version', version: '0.0.11' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('propagates candidates through mutable initializers, local aliases, hoisted var, and respects catch/for/param scopes', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/pass7-regressions.ts',
    [
      "import { AI_PACKAGE_VERSION } from '../package-metadata.generated.ts';",
      'export function leakingOrAssignAfterEmptyDefault(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      "  let version = defaults.clientInfo?.version ?? '';",
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      "  version ||= '0.0.10';",
      '  return makeInfo();',
      '}',
      'export function leakingBlockLocalAfterEmptyDefault(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      "  let version = defaults.clientInfo?.version ?? '';",
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  if (!version) {',
      "    const fallback = '0.0.11';",
      '    version = fallback;',
      '  }',
      '  return makeInfo();',
      '}',
      'export function leakingMultiHopAlias(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  let fallback = defaults.clientInfo?.version;',
      "  fallback ??= '0.0.12';",
      '  const chosen = fallback;',
      '  version = chosen;',
      '  return makeInfo();',
      '}',
      'export function leakingHoistedVar(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  if (!defaults.clientInfo) {',
      "    var version: string | undefined = '0.0.13';",
      '  } else {',
      '    version = defaults.clientInfo.version;',
      '  }',
      '  return makeInfo();',
      '}',
      'export function leakingDestructuredLetAndHelper(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let { version } = defaults.clientInfo ?? {};',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  function applyFallback() {',
      "    version ??= '0.0.14';",
      '  }',
      '  applyFallback();',
      '  return makeInfo();',
      '}',
      'export function leakingDestructuredAssignAndBareCatch(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let v1 = defaults.clientInfo?.version;',
      "  const m1 = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version: v1 });",
      "  ({ version: v1 = '0.0.15' } = defaults.clientInfo ?? {});",
      '  let v2 = defaults.clientInfo?.version;',
      "  const m2 = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version: v2 });",
      '  try {',
      '    void defaults;',
      '  } catch {',
      "    v2 = '0.0.16';",
      '  }',
      '  return [m1(), m2()];',
      '}',
      'export function dynamicControlsAndShadowedScopes(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      "  let v1 = defaults.clientInfo?.version ?? '';",
      "  const make1 = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version: v1 });",
      '  v1 ||= AI_PACKAGE_VERSION;',
      '  let v2 = defaults.clientInfo?.version;',
      "  const make2 = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version: v2 });",
      '  let fb2 = defaults.clientInfo?.version;',
      '  fb2 ??= AI_PACKAGE_VERSION;',
      '  const chosen2 = fb2;',
      '  v2 = chosen2;',
      "  const make3 = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version: v3 });",
      '  if (!defaults.clientInfo) {',
      '    var v3: string | undefined = AI_PACKAGE_VERSION;',
      '  } else {',
      '    v3 = defaults.clientInfo.version;',
      '  }',
      '  let version = AI_PACKAGE_VERSION;',
      "  const make4 = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  try {',
      '    void defaults;',
      '  } catch (version) {',
      "    version = '0.0.10';",
      '    void version;',
      '  }',
      "  for (let version of ['0.0.10']) {",
      "    version = '0.0.10';",
      '    void version;',
      '  }',
      '  function helper(version: string) {',
      "    version = '0.0.10';",
      '    void version;',
      '  }',
      '  helper(AI_PACKAGE_VERSION);',
      '  return [make1(), make2(), make3(), make4()];',
      '}',
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 4, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 10, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 19, rule: 'netscript-identity-version', version: '0.0.12' },
        { line: 27, rule: 'netscript-identity-version', version: '0.0.13' },
        { line: 37, rule: 'netscript-identity-version', version: '0.0.14' },
        { line: 46, rule: 'netscript-identity-version', version: '0.0.15' },
        { line: 49, rule: 'netscript-identity-version', version: '0.0.16' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('splits generic parameter types consistently and propagates assignments in object and class methods while passing controls', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/pass8-regressions.ts',
    [
      "import { AI_PACKAGE_VERSION } from '../package-metadata.generated.ts';",
      'export function leakingGenericArrowDefault() {',
      "  const makeInfo = (version = '0.0.10', opts: Record<string, string> = {}) =>",
      "    ({ name: opts.name ?? 'netscript-ai', version });",
      '  return makeInfo();',
      '}',
      'export function leakingObjectMethodFallback(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      "  const helper = { applyFallback() { version ??= '0.0.11'; } };",
      '  helper.applyFallback();',
      '  return makeInfo();',
      '}',
      'export function leakingClassMethodFallback(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  class Helper {',
      "    applyFallback() { version ??= '0.0.12'; }",
      '  }',
      '  new Helper().applyFallback();',
      '  return makeInfo();',
      '}',
      'export function leakingObjectPropertyArrowFallback(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      "  const helper = { run: () => { version ??= '0.0.13'; } };",
      '  helper.run();',
      '  return makeInfo();',
      '}',
      'export function dynamicControlsAndGenericShadows(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  const makeGeneric = (version = AI_PACKAGE_VERSION, opts: Record<string, string> = {}) =>',
      "    ({ name: opts.name ?? 'netscript-ai', version });",
      '  let version = AI_PACKAGE_VERSION;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  const helper = (version: string, opts: Record<string, string>) => {',
      "    version = '0.0.10';",
      '    return [version, opts];',
      '  };',
      '  const genericHelper = <T extends Record<string, string>>(version: string, opts: T) => {',
      "    version = '0.0.10';",
      '    return [version, opts];',
      '  };',
      '  const objHelper = {',
      '    applyFallback(version: string, opts: Record<string, string>) {',
      "      version = '0.0.10';",
      '      return [version, opts];',
      '    },',
      '    safeUpdate() {',
      '      version ??= AI_PACKAGE_VERSION;',
      '    },',
      '  };',
      '  class ClassHelper {',
      "    version = '0.0.10';",
      '    applyFallback(version: string, opts: Record<string, string>) {',
      "      version = '0.0.10';",
      '      return [version, opts];',
      '    }',
      '  }',
      '  helper(AI_PACKAGE_VERSION, {});',
      '  genericHelper(AI_PACKAGE_VERSION, {});',
      '  objHelper.applyFallback(AI_PACKAGE_VERSION, {});',
      '  objHelper.safeUpdate();',
      '  new ClassHelper().applyFallback(AI_PACKAGE_VERSION, {});',
      '  return [makeGeneric(), makeInfo()];',
      '}',
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 4, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 9, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 16, rule: 'netscript-identity-version', version: '0.0.12' },
        { line: 25, rule: 'netscript-identity-version', version: '0.0.13' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('uses type-aware object member and initializer boundaries for generic constraints, return types, and arrow properties', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/pass9-regressions.ts',
    [
      "import { AI_PACKAGE_VERSION } from '../package-metadata.generated.ts';",
      'export function leakingMethodReturnType() {',
      '  const helper = {',
      "    makeInfo(version = '0.0.10'): Record<string, string> {",
      "      return { name: 'netscript-ai', version };",
      '    },',
      '  };',
      '  return helper.makeInfo();',
      '}',
      'export function leakingGenericMethodConstraint(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  const helper = {',
      '    run<T extends Record<string, string>>(opts: T) {',
      "      version ??= '0.0.11';",
      '      return opts;',
      '    },',
      '  };',
      '  helper.run({});',
      '  return makeInfo();',
      '}',
      'export function leakingMethodReturnTypeAssign(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  const helper = {',
      '    run(opts: Record<string, string>): Record<string, string> {',
      "      version ??= '0.0.12';",
      '      return opts;',
      '    },',
      '  };',
      '  helper.run({});',
      '  return makeInfo();',
      '}',
      'export function leakingGenericArrowProperty(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  const helper = {',
      '    run: <T extends Record<string, string>>(opts: T): Record<string, string> => {',
      "      version ??= '0.0.13';",
      '      return opts;',
      '    },',
      '  };',
      '  helper.run({});',
      '  return makeInfo();',
      '}',
      'export function leakingGenericArrowConstInit() {',
      "  const makeInfo = <T extends Record<string, string>>(version = '0.0.14', opts?: T): Record<string, string> =>",
      "    ({ name: opts?.name ?? 'netscript-ai', version });",
      '  return makeInfo();',
      '}',
      'export function dynamicControls(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  const m1 = {',
      '    makeInfo(version = AI_PACKAGE_VERSION): Record<string, string> {',
      "      return { name: 'netscript-ai', version };",
      '    },',
      '  };',
      '  let version = AI_PACKAGE_VERSION;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  const helper = {',
      '    run<T extends Record<string, string>>(opts: T): Record<string, string> {',
      '      version ??= AI_PACKAGE_VERSION;',
      '      return opts;',
      '    },',
      '    shadow<T extends Record<string, string>>(version: string, opts: T): Record<string, string> {',
      "      version = '0.0.10';",
      '      return { ...opts, version };',
      '    },',
      '    arrow: <T extends Record<string, string>>(version: string, opts: T): Record<string, string> => {',
      "      version = '0.0.10';",
      '      return { ...opts, version };',
      '    },',
      '  };',
      '  const genericConst = <T extends Record<string, string>>(version = AI_PACKAGE_VERSION, opts?: T): Record<string, string> =>',
      "    ({ name: opts?.name ?? 'netscript-ai', version });",
      '  helper.run({});',
      '  helper.shadow(AI_PACKAGE_VERSION, {});',
      '  helper.arrow(AI_PACKAGE_VERSION, {});',
      '  return [m1.makeInfo(), makeInfo(), genericConst()];',
      '}',
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 5, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 12, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 24, rule: 'netscript-identity-version', version: '0.0.12' },
        { line: 36, rule: 'netscript-identity-version', version: '0.0.13' },
        { line: 48, rule: 'netscript-identity-version', version: '0.0.14' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('treats get, set, and async followed by < as generic method names while preserving real accessors and async methods', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/pass10-regressions.ts',
    [
      "import { AI_PACKAGE_VERSION } from '../package-metadata.generated.ts';",
      'export function leakingGenericNamedGet() {',
      '  const helper = {',
      "    get<T extends Record<string, string>>(opts: T, version = '0.0.10'): Record<string, string> {",
      "      return { name: opts.name ?? 'netscript-ai', version };",
      '    },',
      '  };',
      '  return helper.get({});',
      '}',
      'export function leakingGenericNamedAccessorsAndAsync(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let v1 = defaults.clientInfo?.version;',
      "  const m1 = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version: v1 });",
      '  let v2 = defaults.clientInfo?.version;',
      "  const m2 = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version: v2 });",
      '  let v3 = defaults.clientInfo?.version;',
      "  const m3 = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version: v3 });",
      '  let v4 = defaults.clientInfo?.version;',
      "  const m4 = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version: v4 });",
      '  const helper = {',
      '    get<T extends Record<string, string>>(opts: T) {',
      "      v1 ??= '0.0.11';",
      '      return opts;',
      '    },',
      '    set<T extends Record<string, string>>(opts: T) {',
      "      v2 ??= '0.0.12';",
      '      return opts;',
      '    },',
      '    async<T extends Record<string, string>>(opts: T) {',
      "      v3 ??= '0.0.13';",
      '      return opts;',
      '    },',
      '  };',
      '  const asyncHelper = {',
      '    async get<T extends Record<string, string>>(opts: T) {',
      "      v4 ??= '0.0.14';",
      '      return opts;',
      '    },',
      '  };',
      '  helper.get({});',
      '  helper.set({});',
      '  helper.async({});',
      '  void asyncHelper.get({});',
      '  return [m1(), m2(), m3(), m4()];',
      '}',
      'export function leakingClassGenericGet(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = defaults.clientInfo?.version;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  class Helper {',
      '    get<T extends Record<string, string>>(opts: T) {',
      "      version ??= '0.0.15';",
      '      return opts;',
      '    }',
      '  }',
      '  new Helper().get({});',
      '  return makeInfo();',
      '}',
      'export function dynamicControlsAndRealAccessors(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  let version = AI_PACKAGE_VERSION;',
      "  const makeInfo = () => ({ name: defaults.clientInfo?.name ?? 'netscript-ai', version });",
      '  const helper = {',
      '    get<T extends Record<string, string>>(opts: T, ver = AI_PACKAGE_VERSION): Record<string, string> {',
      "      return { name: opts.name ?? 'netscript-ai', version: ver };",
      '    },',
      '    set<T extends Record<string, string>>(version: string, opts: T): Record<string, string> {',
      "      version = '0.0.10';",
      '      return { ...opts, version };',
      '    },',
      '    async<T extends Record<string, string>>(version: string, opts: T): Record<string, string> {',
      "      version = '0.0.10';",
      '      return { ...opts, version };',
      '    },',
      '    get current(): Record<string, string> {',
      "      return { name: 'netscript-ai', version: AI_PACKAGE_VERSION };",
      '    },',
      '    set current(version: string) {',
      "      version = '0.0.10';",
      '      void version;',
      '    },',
      '    async fetch<T extends Record<string, string>>(version: string, opts: T): Promise<Record<string, string>> {',
      "      version = '0.0.10';",
      '      return { ...opts, version };',
      '    },',
      '  };',
      '  return [helper.get({}), helper.current, makeInfo()];',
      '}',
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 5, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 12, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 14, rule: 'netscript-identity-version', version: '0.0.12' },
        { line: 16, rule: 'netscript-identity-version', version: '0.0.13' },
        { line: 18, rule: 'netscript-identity-version', version: '0.0.14' },
        { line: 47, rule: 'netscript-identity-version', version: '0.0.15' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('flags hardcoded versions returned by identity object getters while passing generated and non-getter controls', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/pass11-regressions.ts',
    [
      "import { AI_PACKAGE_VERSION } from '../package-metadata.generated.ts';",
      'export function leakingGetters(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  const direct = defaults.clientInfo ?? {',
      "    name: 'netscript-ai',",
      "    get version() { return '0.0.10'; },",
      '  };',
      '  const computed = {',
      "    name: 'netscript-ai',",
      "    get ['version']() { return '0.0.11'; },",
      '  };',
      '  const fallback = {',
      "    get name() { return 'netscript-ai'; },",
      "    get version(): string { return defaults.clientInfo?.version ?? '0.0.12'; },",
      '  };',
      '  const blockLocal = {',
      "    name: 'netscript-ai',",
      '    get version(): string {',
      '      if (!defaults.clientInfo?.version) {',
      "        const fb = '0.0.13';",
      '        return fb;',
      '      }',
      '      return defaults.clientInfo.version;',
      '    },',
      '  };',
      '  return [direct, computed, fallback, blockLocal];',
      '}',
      'export function dynamicAndNonGetterControls(defaults: { clientInfo?: { name?: string; version?: string } }) {',
      '  const directOk = defaults.clientInfo ?? {',
      "    name: 'netscript-ai',",
      '    get version() { return AI_PACKAGE_VERSION; },',
      '  };',
      '  const computedOk = {',
      "    name: 'netscript-ai',",
      "    get ['version']() { return AI_PACKAGE_VERSION; },",
      '  };',
      '  const fallbackOk = {',
      "    get name() { return 'netscript-ai'; },",
      '    get version(): string { return defaults.clientInfo?.version ?? AI_PACKAGE_VERSION; },',
      '  };',
      '  const nestedArrowOk = {',
      "    name: 'netscript-ai',",
      '    get version(): string {',
      "      const unused = () => '0.0.10';",
      '      void unused;',
      '      return AI_PACKAGE_VERSION;',
      '    },',
      '  };',
      '  const ordinaryMethodAndSetterOk = {',
      "    name: 'netscript-ai',",
      "    version() { return '0.0.10'; },",
      '    set tag(v: string) { void v; },',
      '  };',
      '  return [directOk, computedOk, fallbackOk, nestedArrowOk, ordinaryMethodAndSetterOk];',
      '}',
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 5, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 9, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 13, rule: 'netscript-identity-version', version: '0.0.12' },
        { line: 20, rule: 'netscript-identity-version', version: '0.0.13' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('distinguishes braced switch case/default clauses from object properties in getters and blocks', async () => {
  const root = await fixtureWithFile(
    'packages/ai/src/mcp/pass12-regressions.ts',
    [
      "import { AI_PACKAGE_VERSION } from '../package-metadata.generated.ts';",
      'export function leakingBracedCase(version?: string) {',
      '  return {',
      "    name: 'netscript-ai',",
      '    get version(): string {',
      '      switch (version) {',
      "        case undefined: { return '0.0.10'; }",
      '        default: return AI_PACKAGE_VERSION;',
      '      }',
      '    },',
      '  };',
      '}',
      'export function leakingBracedDefault(version?: string) {',
      '  return {',
      "    name: 'netscript-ai',",
      '    get version(): string {',
      '      switch (version) {',
      '        case AI_PACKAGE_VERSION: return AI_PACKAGE_VERSION;',
      "        default: { return '0.0.11'; }",
      '      }',
      '    },',
      '  };',
      '}',
      'export function leakingBracedCaseLocalConst(version?: string) {',
      '  return {',
      "    name: 'netscript-ai',",
      '    get version(): string {',
      '      switch (version) {',
      '        case undefined: {',
      "          const fallback = '0.0.12';",
      '          return fallback;',
      '        }',
      '        default: return AI_PACKAGE_VERSION;',
      '      }',
      '    },',
      '  };',
      '}',
      'export function leakingDefaultNamedObjectProp() {',
      '  return {',
      "    default: { name: 'netscript-ai', version: '0.0.13' },",
      "    case: { name: 'netscript-ai', version: '0.0.14' },",
      '  };',
      '}',
      'export function leakingTernaryMemberDefault(options?: { default: { name: string; version: string } }) {',
      "  const a = options ? options.default : { name: 'netscript-ai', version: '0.0.15' };",
      "  const b = options ? options?.default : { name: 'netscript-ai', version: '0.0.16' };",
      '  return [a, b];',
      '}',
      'export function leakingSwitchCaseMemberDefault(mode: string, options: { default: string }, optional?: { default: string }) {',
      '  const a = {',
      "    name: 'netscript-ai',",
      '    get version(): string {',
      '      switch (mode) {',
      "        case options.default: { return '0.0.17'; }",
      '        default: return AI_PACKAGE_VERSION;',
      '      }',
      '    },',
      '  };',
      '  const b = {',
      "    name: 'netscript-ai',",
      '    get version(): string {',
      '      switch (mode) {',
      "        case optional?.default: { return '0.0.18'; }",
      '        default: return AI_PACKAGE_VERSION;',
      '      }',
      '    },',
      '  };',
      '  return [a, b];',
      '}',
      'export function dynamicSwitchAndNestedObjectControls(version?: string, options?: { default: { name: string; version: string } }, modeOpts?: { default: string }) {',
      "  const ternaryOk = options ? options.default : { name: 'netscript-ai', version: AI_PACKAGE_VERSION };",
      '  const switchDefaultAccessOk = {',
      "    name: 'netscript-ai',",
      '    get version(): string {',
      '      switch (version) {',
      '        case modeOpts?.default: { return AI_PACKAGE_VERSION; }',
      "        case (modeOpts ?? { default: '' }).default: { return AI_PACKAGE_VERSION; }",
      '        default: return AI_PACKAGE_VERSION;',
      '      }',
      '    },',
      '  };',
      '  const caseOk = {',
      "    name: 'netscript-ai',",
      '    get version(): string {',
      '      switch (version) {',
      '        case undefined: {',
      '          const fallback = AI_PACKAGE_VERSION;',
      '          return fallback;',
      '        }',
      '        default: { return AI_PACKAGE_VERSION; }',
      '      }',
      '    },',
      '  };',
      '  const nestedObjectOk = {',
      "    name: 'netscript-ai',",
      '    get version(): string {',
      '      switch (version) {',
      '        case undefined: {',
      "          const helper = () => ({ other: '0.0.10' });",
      '          void helper;',
      '          return AI_PACKAGE_VERSION;',
      '        }',
      '        default: return AI_PACKAGE_VERSION;',
      '      }',
      '    },',
      '  };',
      '  return [ternaryOk, switchDefaultAccessOk, caseOk, nestedObjectOk];',
      '}',
      '',
    ].join('\n'),
  );
  try {
    const result = await scanHardcodedPackageVersions(['packages'], root);
    assertEquals(
      result.findings.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        version: finding.version,
      })),
      [
        { line: 7, rule: 'netscript-identity-version', version: '0.0.10' },
        { line: 19, rule: 'netscript-identity-version', version: '0.0.11' },
        { line: 31, rule: 'netscript-identity-version', version: '0.0.12' },
        { line: 40, rule: 'netscript-identity-version', version: '0.0.13' },
        { line: 41, rule: 'netscript-identity-version', version: '0.0.14' },
        { line: 45, rule: 'netscript-identity-version', version: '0.0.15' },
        { line: 46, rule: 'netscript-identity-version', version: '0.0.16' },
        { line: 54, rule: 'netscript-identity-version', version: '0.0.17' },
        { line: 63, rule: 'netscript-identity-version', version: '0.0.18' },
      ],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

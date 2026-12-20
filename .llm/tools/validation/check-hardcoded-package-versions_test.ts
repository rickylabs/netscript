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

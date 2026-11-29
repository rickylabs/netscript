import { checkGeneratedFiles } from '../../../.llm/tools/testing/check-generated-files.ts';
import { assert, assertEquals, assertFalse } from '@std/assert';

const PRIVATE_ADAPTER_NAMES = [
  'createHttpClientLink',
  'createInProcessClientLink',
  'createInProcessFetch',
  'resolveInProcessOrigin',
  'resetInProcessRootSnapshotForTest',
  'resolveRootAsyncSnapshot',
  'runDetached',
  'RootAsyncSnapshot',
  'SDK_CLIENT_TRANSPORT_FACTORY',
  'getSdkClientTransportFactory',
  'attachSdkClientTransportFactory',
  'createFetchRpcClientLink',
  'createTracedRpcFetch',
  'createPartitionedDedupePlugin',
  'PartitionedDedupePluginOptions',
  'resolveSdkClientDedupePartition',
  'ClientLinkPort',
  'ClientLinkCallOptions',
  'SdkClientLogicalCall',
  'PreparedOutboundHeaders',
  'PreparedSdkClientCall',
  'PreparedOutboundHeadersPort',
  'ProcedureMetadataPort',
  'ClientTransportPolicyPort',
  'StableV1ResolvedEpoch',
  'stableV1PreparedCall',
  'resolveTransportPolicy',
  'ResolvedTransportPolicy',
  'ResolvedCallTransportPolicy',
  'ResolvedTransportCacheGroup',
] as const;

const IN_PROCESS_SERVER_ONLY_SYMBOLS = [
  'InProcessServiceApp',
  'InProcessServiceRegistry',
  'InProcessServiceError',
  'InProcessServiceErrorCode',
  'CreateInProcessServiceClientOptions',
  'captureInProcessRootSnapshot',
  'createInProcessTransport',
  'createInProcessServiceClient',
  'createInProcessServiceRegistry',
  'registerInProcessService',
  'unregisterInProcessService',
  'resolveInProcessService',
  'clearInProcessServices',
] as const;

const CONTRIBUTION_PUBLIC_SYMBOLS = [
  'SdkClientContributionProtocol',
  'SdkClientContributionId',
  'SdkClientProcedureDescriptor',
  'SdkClientTransportDescriptor',
  'SdkClientPrepareOptions',
  'SdkClientRequestPatch',
  'SdkClientContextDeclaration',
  'SdkClientCachePartitionOptions',
  'SdkClientResponseCache',
  'SdkClientContribution',
  'SdkClientContributionContext',
  'ValidateSdkClientContributions',
  'SdkClientServerKeySuffix',
  'SdkClientContributionError',
  'SdkClientContributionErrorCode',
  'SdkClientContributionDiagnostic',
  'defineSdkClientContribution',
] as const;

const REJECTED_PACKED_IMPORTS = [
  '@netscript/sdk/internal/client-contributions',
  '@netscript/sdk/internal/client-contributions/adapter-ports',
  '@netscript/sdk/internal/client-contributions/dedupe-partition',
  '@netscript/sdk/client-contributions',
  '@netscript/sdk/internal/transport-policy',
  '@netscript/sdk/internal/fetch-rpc-link',
  '@netscript/sdk/internal/partitioned-dedupe-plugin',
  '@netscript/sdk/internal/client-transport-symbol',
  '@netscript/sdk/in-process/client-link',
  '@netscript/sdk/in-process/fetch-adapter',
  '@netscript/sdk/in-process/root-snapshot',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function findNamedNode(value: unknown, name: string): Record<string, unknown> | undefined {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findNamedNode(entry, name);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  if (value.name === name) return value;
  for (const entry of Object.values(value)) {
    const found = findNamedNode(entry, name);
    if (found !== undefined) return found;
  }
  return undefined;
}

async function runCommand(
  command: string,
  args: readonly string[],
  cwd?: string,
): Promise<Deno.CommandOutput> {
  return await new Deno.Command(command, {
    args: [...args],
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
}

function runDeno(args: readonly string[], cwd?: string): Promise<Deno.CommandOutput> {
  return runCommand(Deno.execPath(), args, cwd);
}

function outputText(output: Deno.CommandOutput): string {
  return new TextDecoder().decode(output.stderr);
}

Deno.test('public SDK entrypoints omit every prohibited link and private adapter identity', async () => {
  const entrypoints = [
    new URL('../mod.ts', import.meta.url).href,
    new URL('../src/client/mod.ts', import.meta.url).href,
    new URL('../src/ports/mod.ts', import.meta.url).href,
    new URL('../src/presets/mod.ts', import.meta.url).href,
    new URL('../src/desktop/mod.ts', import.meta.url).href,
    new URL('../src/in-process/mod.ts', import.meta.url).href,
  ];

  for (const entrypoint of entrypoints) {
    const output = await runDeno(['doc', '--json', entrypoint]);
    assertEquals(output.code, 0, outputText(output));
    const documentation = new TextDecoder().decode(output.stdout);
    for (const privateName of PRIVATE_ADAPTER_NAMES) {
      assertFalse(
        documentation.includes(privateName),
        `${entrypoint} leaks private adapter identity ${privateName}`,
      );
    }
  }
});

Deno.test('RFC 0011 F-5 export counts and server-only subpath boundaries stay bounded', async () => {
  const expectations: ReadonlyArray<{
    readonly label: string;
    readonly url: URL;
    readonly maxSymbols: number;
    readonly forbidInProcessSymbols: boolean;
  }> = [
    {
      label: './in-process',
      url: new URL('../src/in-process/mod.ts', import.meta.url),
      maxSymbols: 14,
      forbidInProcessSymbols: false,
    },
    {
      label: './ports',
      url: new URL('../src/ports/mod.ts', import.meta.url),
      maxSymbols: 97,
      forbidInProcessSymbols: true,
    },
    {
      label: './presets',
      url: new URL('../src/presets/mod.ts', import.meta.url),
      maxSymbols: 95,
      forbidInProcessSymbols: true,
    },
    {
      label: './client',
      url: new URL('../src/client/mod.ts', import.meta.url),
      maxSymbols: 56,
      forbidInProcessSymbols: true,
    },
    {
      label: '.',
      url: new URL('../mod.ts', import.meta.url),
      maxSymbols: 161,
      forbidInProcessSymbols: true,
    },
  ];

  for (const entry of expectations) {
    const output = await runDeno(['doc', '--frozen', '--json', entry.url.href]);
    assertEquals(output.code, 0, outputText(output));
    const parsed = JSON.parse(new TextDecoder().decode(output.stdout)) as {
      readonly nodes?: Record<string, { readonly symbols?: readonly { readonly name?: string }[] }>;
    };
    const moduleKey = Object.keys(parsed.nodes ?? {})[0];
    assert(moduleKey !== undefined, `deno doc --json returned no nodes for ${entry.label}`);
    const symbols = parsed.nodes?.[moduleKey]?.symbols ?? [];
    const symbolNames = new Set(symbols.map((s) => s.name).filter((n): n is string => Boolean(n)));

    assert(
      symbols.length <= entry.maxSymbols,
      `${entry.label} exported ${symbols.length} symbols (max ${entry.maxSymbols})`,
    );
    assert(
      symbolNames.has('ServiceClientTransport'),
      `${entry.label} must export ServiceClientTransport`,
    );

    if (entry.forbidInProcessSymbols) {
      for (const serverSymbol of IN_PROCESS_SERVER_ONLY_SYMBOLS) {
        assertFalse(
          symbolNames.has(serverSymbol),
          `Universal entrypoint ${entry.label} must not export server-only ${serverSymbol}`,
        );
      }
    } else {
      assertEquals(symbols.length, 14, './in-process must export exactly the 14 RFC 0011 symbols');
      for (const serverSymbol of IN_PROCESS_SERVER_ONLY_SYMBOLS) {
        assert(
          symbolNames.has(serverSymbol),
          `./in-process must export ${serverSymbol}`,
        );
      }
    }
  }

  // Multi-entrypoint JSR package doc-lint across ./in-process + ./client must exit 0.
  const combinedLint = await runDeno([
    'doc',
    '--frozen',
    '--lint',
    new URL('../src/in-process/mod.ts', import.meta.url).href,
    new URL('../src/client/mod.ts', import.meta.url).href,
  ]);
  assertEquals(
    combinedLint.code,
    0,
    `Combined deno doc --lint across ./in-process and ./client failed:\n${
      outputText(combinedLint)
    }`,
  );
});

Deno.test('new SDK client-contribution declarations contain zero oRPC identity', async () => {
  const output = await runDeno([
    'doc',
    '--json',
    new URL('../mod.ts', import.meta.url).href,
  ]);
  assertEquals(output.code, 0, outputText(output));
  const documentation: unknown = JSON.parse(new TextDecoder().decode(output.stdout));

  for (const symbol of CONTRIBUTION_PUBLIC_SYMBOLS) {
    const node = findNamedNode(documentation, symbol);
    assert(node !== undefined, `deno doc --json omitted ${symbol}`);
    const declaration = JSON.stringify(node);
    assertFalse(declaration.includes('@orpc'), `${symbol} leaks an @orpc identity`);
    assertFalse(declaration.includes('npm:'), `${symbol} leaks an npm identity`);
  }
});

Deno.test('packed SDK rejects all client-contribution private subpaths', async () => {
  const packageRoot = new URL('..', import.meta.url).pathname;
  const temporaryRoot = await Deno.makeTempDir({ prefix: 'netscript-sdk-packed-' });
  const tarball = `${temporaryRoot}/netscript-sdk.tgz`;
  const consumer = `${temporaryRoot}/consumer`;
  await Deno.mkdir(consumer);

  try {
    const packed = await runDeno(
      ['pack', '--allow-dirty', '--output', tarball],
      packageRoot,
    );
    assertEquals(packed.code, 0, outputText(packed));
    await Deno.writeTextFile(
      `${consumer}/package.json`,
      JSON.stringify({
        private: true,
        type: 'module',
        dependencies: {
          '@netscript/sdk': 'file:../netscript-sdk.tgz',
        },
      }),
    );
    await Deno.writeTextFile(
      `${consumer}/deno.json`,
      JSON.stringify({ nodeModulesDir: 'manual' }),
    );

    const installed = await runCommand(
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
      consumer,
    );
    assertEquals(installed.code, 0, outputText(installed));

    await Deno.writeTextFile(
      `${consumer}/probe.ts`,
      "import { createServiceClient } from '@netscript/sdk/client';\n" +
        "import { createInProcessTransport } from '@netscript/sdk/in-process';\n" +
        'void createServiceClient;\nvoid createInProcessTransport;\n',
    );
    const positive = await checkGeneratedFiles({ args: ['check', 'probe.ts'], cwd: consumer });
    assertEquals(positive.code, 0, outputText(positive));

    for (const specifier of REJECTED_PACKED_IMPORTS) {
      await Deno.writeTextFile(
        `${consumer}/probe.ts`,
        `import '${specifier}';\n`,
      );
      const negative = await checkGeneratedFiles({ args: ['check', 'probe.ts'], cwd: consumer });
      assert(negative.code !== 0, `${specifier} unexpectedly imported from the packed SDK`);
    }
  } finally {
    await Deno.remove(temporaryRoot, { recursive: true });
  }
});

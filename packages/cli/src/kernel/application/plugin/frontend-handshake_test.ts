import { assertEquals, assertStringIncludes } from '@std/assert';
import {
  collectFrontendPointers,
  deriveFrontendHandshakes,
  describeRejectedEnvelope,
  formatFrontendHandshakes,
  type InstalledInstallerManifest,
  parseFrontendHandshakeCache,
  partitionRejectedEnvelopes,
  renderFrontendHandshakeCache,
  sameFrontendHandshakes,
} from './frontend-handshake.ts';
import {
  installedJsrSpecifier,
  parsePluginInstallationRecord,
} from './plugin-installation-record.ts';

const app1 = { contract: { family: 'app', major: 1 } };
const devtools1 = { contract: { family: 'devtools', major: 1 } };

Deno.test('deriveFrontendHandshakes reads a single envelope default export', () => {
  assertEquals(deriveFrontendHandshakes({ default: app1 }), {
    ok: true,
    handshakes: [{ family: 'app', major: 1 }],
    rejected: [],
  });
});

Deno.test('deriveFrontendHandshakes de-duplicates and sorts sibling envelopes', () => {
  const result = deriveFrontendHandshakes({
    default: [devtools1, app1, { ...app1, id: 'second' }, {
      contract: { family: 'app', major: 2 },
    }],
  });
  assertEquals(result, {
    ok: true,
    handshakes: [
      { family: 'app', major: 1 },
      { family: 'app', major: 2 },
      { family: 'devtools', major: 1 },
    ],
    rejected: [],
  });
});

for (
  const [name, namespace] of [
    ['no default export', { envelopes: [app1] }],
    ['an empty envelope list', { default: [] }],
    ['a non-object namespace', null],
  ] as const
) {
  Deno.test(`deriveFrontendHandshakes fails a module with ${name}`, () => {
    assertEquals(deriveFrontendHandshakes(namespace).ok, false);
  });
}

for (
  const [name, envelope, family] of [
    ['an envelope without a contract', { kind: 'route' }, null],
    ['a non-integer major', { contract: { family: 'app', major: 1.5 } }, 'app'],
    ['a zero major', { contract: { family: 'app', major: 0 } }, 'app'],
    ['an empty family', { contract: { family: '', major: 1 } }, null],
  ] as const
) {
  Deno.test(`deriveFrontendHandshakes rejects ${name} and attributes its family`, () => {
    const result = deriveFrontendHandshakes({ default: [envelope] });
    assertEquals(result.ok, true);
    if (!result.ok) return;
    assertEquals(result.handshakes, []);
    assertEquals(result.rejected.map((entry) => [entry.index, entry.family]), [[0, family]]);
  });
}

Deno.test('a malformed devtools sibling keeps the app handshake and is advisory', () => {
  const result = deriveFrontendHandshakes({
    default: [app1, { contract: { family: 'devtools', major: 0 } }],
  });
  assertEquals(result.ok, true);
  if (!result.ok) return;
  assertEquals(result.handshakes, [{ family: 'app', major: 1 }]);
  const { blocking, advisory } = partitionRejectedEnvelopes(result.rejected);
  assertEquals(blocking, []);
  assertEquals(advisory.map((entry) => [entry.index, entry.family]), [[1, 'devtools']]);
  assertStringIncludes(describeRejectedEnvelope(advisory[0]!), 'devtools envelope 1');
});

Deno.test('a malformed app or unattributed envelope blocks generation', () => {
  const result = deriveFrontendHandshakes({
    default: [devtools1, { contract: { family: 'app', major: 'one' } }, { contract: {} }],
  });
  assertEquals(result.ok, true);
  if (!result.ok) return;
  assertEquals(result.handshakes, [{ family: 'devtools', major: 1 }]);
  const { blocking, advisory } = partitionRejectedEnvelopes(result.rejected);
  assertEquals(advisory, []);
  assertEquals(blocking.map((entry) => entry.family), ['app', null]);
  assertStringIncludes(describeRejectedEnvelope(blocking[1]!), 'unattributed envelope 2');
});

function record(installationId: string, packageName: string, source?: string) {
  return {
    installationId,
    mountId: installationId,
    packageName,
    version: '1.2.3',
    source: source ?? `jsr:${packageName}@1.2.3`,
  };
}

function installed(
  directory: string,
  value: unknown,
  installationRecord?: unknown,
): InstalledInstallerManifest {
  const installation = directory.split('/').pop()!;
  return {
    path: `/p/${directory}/scaffold.plugin.json`,
    installation,
    value,
    ...(installationRecord === undefined ? {} : { installationRecord }),
  };
}

const POINTER = { export: './frontend', framework: 'fresh' };

Deno.test('collectFrontendPointers keys valid pointers by installation id', () => {
  const collected = collectFrontendPointers([
    installed(
      'plugins/zeta',
      { name: '@acme/zeta', frontend: POINTER },
      record('zeta', '@acme/zeta'),
    ),
    installed('plugins/plain', { name: '@acme/plain' }),
    installed(
      'plugins/bad',
      { name: '@acme/bad', frontend: { export: '/abs', framework: 'fresh', major: 1 } },
      record('bad', '@acme/bad'),
    ),
  ]);

  assertEquals(
    collected.pointers.map((
      entry,
    ) => [entry.installationId, entry.packageName, entry.pointer.export]),
    [['zeta', '@acme/zeta', './frontend']],
  );
  assertEquals(collected.problems.length, 1);
  assertEquals(collected.problems[0]?.kind, 'invalid-pointer');
  assertEquals(collected.problems[0]?.installationId, 'bad');
  assertStringIncludes(collected.problems[0]?.message ?? '', '@acme/bad');
  assertEquals(collected.problems[0]?.issues.length, 2);
});

Deno.test('two installations of one package under different names are two pointers', () => {
  const collected = collectFrontendPointers([
    installed(
      'plugins/crons-a',
      { name: '@acme/crons', frontend: POINTER },
      record('crons-a', '@acme/crons'),
    ),
    installed(
      'plugins/crons-b',
      { name: '@acme/crons', frontend: { export: './ui', framework: 'fresh' } },
      record('crons-b', '@acme/crons'),
    ),
  ]);
  assertEquals(collected.problems, []);
  assertEquals(
    collected.pointers.map((
      entry,
    ) => [entry.installationId, entry.packageName, entry.pointer.export]),
    [['crons-a', '@acme/crons', './frontend'], ['crons-b', '@acme/crons', './ui']],
  );
});

Deno.test('a duplicate installation id across install roots is rejected for every copy', () => {
  const collected = collectFrontendPointers([
    installed('crons', { name: '@acme/crons', frontend: POINTER }, record('crons', '@acme/crons')),
    installed(
      'plugins/crons',
      { name: '@acme/crons', frontend: POINTER },
      record('crons', '@acme/crons'),
    ),
  ]);
  assertEquals(collected.pointers, []);
  assertEquals(collected.problems.map((problem) => [problem.kind, problem.installationId]), [
    ['invalid-installation', 'crons'],
    ['invalid-installation', 'crons'],
  ]);
  assertStringIncludes(collected.problems[0]?.message ?? '', '/p/plugins/crons');
  assertStringIncludes(collected.problems[1]?.message ?? '', '/p/crons');
});

Deno.test('a duplicate mount id is rejected even when installation ids differ', () => {
  const collected = collectFrontendPointers([
    installed('plugins/a', { name: '@acme/a', frontend: POINTER }, record('a', '@acme/a')),
    installed('plugins/b', { name: '@acme/b', frontend: POINTER }, {
      ...record('b', '@acme/b'),
      mountId: 'a',
    }),
  ]);
  assertEquals(collected.pointers, []);
  assertEquals(collected.problems.map((problem) => problem.installationId), ['a', 'b']);
});

Deno.test('a frontend pointer without an installation record asks for a reinstall', () => {
  const collected = collectFrontendPointers([
    installed('plugins/crons', { name: '@acme/crons', frontend: POINTER }),
  ]);
  assertEquals(collected.pointers, []);
  const [problem] = collected.problems;
  assertEquals(problem?.kind, 'invalid-installation');
  assertEquals(problem?.installationId, 'crons');
  assertStringIncludes(problem?.message ?? '', 'has no installation record');
  assertStringIncludes(
    problem?.message ?? '',
    'reinstall to record the installation (`netscript plugin install --name crons …`)',
  );
});

Deno.test('an invalid installation record is reported with its issues', () => {
  const collected = collectFrontendPointers([
    installed('plugins/crons', { name: '@acme/crons', frontend: POINTER }, {
      ...record('crons', '@acme/crons'),
      source: 'jsr:@acme/crons@^1',
      version: '',
    }),
  ]);
  const [problem] = collected.problems;
  assertEquals(problem?.kind, 'invalid-installation');
  assertStringIncludes(problem?.message ?? '', 'invalid installation record');
  assertEquals(problem?.issues, ['installation.version: expected a non-empty string']);
});

Deno.test('parsePluginInstallationRecord binds a JSR source to the exact package version', () => {
  assertEquals(parsePluginInstallationRecord(record('crons', '@acme/crons')).ok, true);
  assertEquals(
    parsePluginInstallationRecord(record('crons', '@acme/crons', '/srv/plugins/crons')).ok,
    true,
  );
  for (
    const source of ['jsr:@acme/crons@1', 'jsr:@acme/other@1.2.3', 'jsr:@acme/crons', 'crons']
  ) {
    const parsed = parsePluginInstallationRecord(record('crons', '@acme/crons', source));
    assertEquals(parsed.ok, false, source);
    if (!parsed.ok) assertStringIncludes(parsed.issues[0] ?? '', 'installation.source');
  }
  assertEquals(parsePluginInstallationRecord(null).ok, false);
  assertEquals(installedJsrSpecifier('@acme/crons', '1.2.3'), 'jsr:@acme/crons@1.2.3');
});

Deno.test('parsePluginInstallationRecord requires an exact installed version', () => {
  for (const version of ['1.2.3', '0.0.1-alpha.12', '2.0.0-rc.1+build.5']) {
    const exact = {
      ...record('crons', '@acme/crons'),
      version,
      source: `jsr:@acme/crons@${version}`,
    };
    assertEquals(parsePluginInstallationRecord(exact).ok, true, version);
  }
  for (const version of ['^1.0.0', '1.x', '~1.2.3', '1.2', 'latest', '>=1.0.0', '1.2.3 || 2.0.0']) {
    for (const source of [`jsr:@acme/crons@${version}`, '/srv/plugins/crons']) {
      const parsed = parsePluginInstallationRecord({
        ...record('crons', '@acme/crons'),
        version,
        source,
      });
      assertEquals(parsed.ok, false, `${version} ${source}`);
      if (!parsed.ok) {
        assertEquals(parsed.issues, [
          `installation.version: expected an exact version such as 1.2.3, found ${version}`,
        ]);
      }
    }
  }
});

Deno.test('a record whose package name differs from the installed manifest name is rejected', () => {
  const collected = collectFrontendPointers([
    installed(
      'plugins/crons',
      { name: '@acme/crons', frontend: POINTER },
      record('crons', '@acme/other'),
    ),
  ]);
  assertEquals(collected.pointers, []);
  const [problem] = collected.problems;
  assertEquals(problem?.kind, 'invalid-installation');
  assertStringIncludes(problem?.message ?? '', 'invalid installation record');
  assertEquals(problem?.issues, [
    'installation.packageName: expected @acme/crons (the installed manifest name), found @acme/other',
  ]);
});

Deno.test('collectFrontendPointers reports an unparsable manifest by path and installation', () => {
  const collected = collectFrontendPointers([{
    path: '/p/plugins/broken/scaffold.plugin.json',
    installation: 'broken',
    parseError: 'Unexpected end of JSON input',
  }]);
  assertEquals(collected.pointers, []);
  assertEquals(collected.problems.length, 1);
  const [problem] = collected.problems;
  assertEquals(problem?.kind, 'invalid-manifest');
  assertEquals(problem?.installationId, 'broken');
  assertStringIncludes(problem?.message ?? '', '/p/plugins/broken/scaffold.plugin.json');
  assertStringIncludes(problem?.message ?? '', 'installation "broken"');
  assertEquals(problem?.issues, ['Unexpected end of JSON input']);
});

Deno.test('handshake cache renders deterministically and parses back', () => {
  const rendered = renderFrontendHandshakeCache({
    schemaVersion: 1,
    plugins: {
      'zeta': {
        packageName: '@acme/zeta',
        export: './frontend',
        framework: 'fresh',
        handshakes: [{ family: 'devtools', major: 1 }, { family: 'app', major: 1 }],
      },
      'alpha': {
        packageName: '@acme/alpha',
        export: './ui',
        framework: 'fresh',
        handshakes: [{ family: 'app', major: 2 }],
      },
    },
  });
  assertEquals(rendered.endsWith('\n'), true);
  assertEquals(Object.keys(JSON.parse(rendered).plugins), ['alpha', 'zeta']);
  const parsed = parseFrontendHandshakeCache(rendered);
  assertEquals(parsed?.plugins['zeta']?.packageName, '@acme/zeta');
  assertEquals(parsed?.plugins['zeta']?.handshakes, [
    { family: 'app', major: 1 },
    { family: 'devtools', major: 1 },
  ]);
  assertEquals(renderFrontendHandshakeCache(parsed!), rendered);
});

Deno.test('parseFrontendHandshakeCache rejects malformed caches', () => {
  assertEquals(parseFrontendHandshakeCache('not json'), undefined);
  assertEquals(parseFrontendHandshakeCache('{"schemaVersion":2,"plugins":{}}'), undefined);
  assertEquals(
    parseFrontendHandshakeCache(
      '{"schemaVersion":1,"plugins":{"x":{"packageName":"@a/x","export":"./f","framework":"react","handshakes":[]}}}',
    ),
    undefined,
  );
  assertEquals(
    parseFrontendHandshakeCache(
      '{"schemaVersion":1,"plugins":{"x":{"export":"./f","framework":"fresh","handshakes":[]}}}',
    ),
    undefined,
  );
});

Deno.test('handshake comparison and formatting', () => {
  assertEquals(
    sameFrontendHandshakes([{ family: 'app', major: 1 }], [{ family: 'app', major: 1 }]),
    true,
  );
  assertEquals(
    sameFrontendHandshakes([{ family: 'app', major: 1 }], [{ family: 'app', major: 2 }]),
    false,
  );
  assertEquals(formatFrontendHandshakes([]), '(none)');
  assertEquals(
    formatFrontendHandshakes([{ family: 'app', major: 1 }, { family: 'devtools', major: 1 }]),
    'app@1, devtools@1',
  );
});

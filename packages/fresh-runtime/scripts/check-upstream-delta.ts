/**
 * Compare the port to the authenticated RFC 0017 archive. Accept a local .tgz for offline use.
 * No registry version discovery, installation or execution of upstream code.
 */
const root = new URL('../', import.meta.url);
const version = '3.0.0-alpha.202610031718';
const url = `https://registry.npmjs.org/@frsh/fresh/-/fresh-${version}.tgz`;
const integrity =
  'sha512-0rPflVXbtmTYGBmGdZKf5ob8Oi4ZjCyS3pVnCBPmmiDI/ZLGZmwiZ3/fUjebrIVZ1gkRVEwb42zCMUBT8u9t2w==';

const groups: [string[], string[]][] = [
  ...['app', 'context', 'handler', 'modules', 'serialization'].map(
    (name): [string[], string[]] => [[`server/${name}.js`], [`server/${name}.ts`]],
  ),
  [['server/types.d.ts'], ['domain/types.ts']],
  [['server/errors.js'], ['entrypoints/errors.ts']],
  [['server/render.js'], [
    'server/render-hooks.ts',
    'server/render-page.ts',
    'server/render-partial.ts',
  ]],
  [['runtime/head.js', 'runtime/partial.js', 'runtime/navigation.js'], ['runtime/components.ts']],
  [[
    'vendor/devalue/constants.js',
    'vendor/devalue/utils.js',
    'vendor/devalue/uneval.js',
    'vendor/devalue/index.d.ts',
  ], ['vendor/devalue/graph.js', 'vendor/devalue/uneval.js', 'vendor/devalue/uneval.d.ts']],
];

/** Reject a different archive before handing any bytes to tar. */
export async function verifyArchive(bytes: Uint8Array<ArrayBuffer>): Promise<void> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-512', bytes));
  if ('sha512-' + digest.toBase64() !== integrity) {
    throw new Error('Fresh archive integrity mismatch');
  }
}

async function download(): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Archive fetch failed with HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function compare(dir: string, upstream: string[], local: string[]) {
  const left = await Promise.all(
    upstream.map((path) => Deno.readTextFile(`${dir}/package/dist/${path}`)),
  );
  const right = await Promise.all(
    local.map((path) => Deno.readTextFile(new URL('src/' + path, root))),
  );
  await Deno.writeTextFile(`${dir}/upstream`, left.join(''));
  await Deno.writeTextFile(`${dir}/local`, right.join(''));
  const diff = await new Deno.Command('git', {
    cwd: dir,
    args: ['diff', '--no-index', '--no-ext-diff', '--numstat', 'upstream', 'local'],
  }).output();
  if (diff.code > 1) throw new Error(new TextDecoder().decode(diff.stderr));
  const [added, removed] = diff.code === 0
    ? [0, 0]
    : new TextDecoder().decode(diff.stdout).split('\t', 2).map(Number);
  return { upstream, local, added, removed };
}

async function main(path?: string): Promise<void> {
  const bytes = path ? await Deno.readFile(path) : await download();
  await verifyArchive(bytes);
  const dir = await Deno.makeTempDir();
  try {
    await Deno.writeFile(`${dir}/fresh.tgz`, bytes);
    const tar = await new Deno.Command('tar', {
      cwd: dir,
      args: [
        '-xzf',
        'fresh.tgz',
        'package/LICENSE',
        'package/package.json',
        'package/dist/vendor/devalue/LICENSE',
        ...groups.flatMap(([sources]) => sources.map((source) => 'package/dist/' + source)),
      ],
    }).output();
    if (!tar.success) throw new Error(new TextDecoder().decode(tar.stderr));
    const pkg = JSON.parse(await Deno.readTextFile(`${dir}/package/package.json`));
    if (pkg.version !== version || pkg.name !== '@frsh/fresh') {
      throw new Error('Unexpected package');
    }
    const notices = await Deno.readTextFile(new URL('THIRD_PARTY_NOTICES.md', root));
    for (const path of ['LICENSE', 'dist/vendor/devalue/LICENSE']) {
      const license = await Deno.readTextFile(`${dir}/package/${path}`);
      if (!notices.includes(license)) throw new Error(`Notice differs from ${path}`);
    }
    const delta = [];
    for (const [upstream, local] of groups) delta.push(await compare(dir, upstream, local));
    console.log(JSON.stringify({ url, integrity, delta }, null, 2));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

if (import.meta.main) await main(Deno.args[0]);

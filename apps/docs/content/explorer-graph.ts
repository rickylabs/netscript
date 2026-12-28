import type { DocsSiteManifest } from '../../../tools/docs-site/manifest/contract.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import type { Explorer, PackageNode } from './explorer-model.ts';
import { join } from '@std/path';

/** Every published package stands in one group. The build stops when a new one has none. */
const GROUPS: Readonly<Record<string, string>> = {
  Services: 'service sdk contracts config plugin',
  Web: 'fresh fresh-runtime fresh-ui fresh-ui-themes charts plugin-frontend-core',
  Data: 'database database-drizzle database-drizzle-mssql database-drizzle-mysql ' +
    'database-drizzle-postgres database-drizzle-sqlite database-drizzle-turso kv',
  Background: 'queue cron watchers plugin-workers plugin-workers-core plugin-sagas ' +
    'plugin-sagas-core plugin-streams plugin-streams-core plugin-triggers plugin-triggers-core',
  Identity: 'auth-better-auth auth-kv-oauth auth-workos plugin-auth plugin-auth-core ' +
    'directory-ldap plugin-directory-core',
  Messages: 'email sms push-fcm push-webpush plugin-notifications plugin-notifications-core',
  AI: 'ai mcp plugin-ai plugin-ai-core',
  Operations: 'aspire cli telemetry logger runtime-config devtools-core bench',
};

const REPOSITORY = join(import.meta.dirname!, '../../..');
/** These folders hold no code that a package brings to an application. */
const UNSHIPPED = /^(?:tests|fixtures|examples|benchmarks|templates|e2e|node_modules|\..*)$/;
const IMPORT =
  /^(?:import|export)\b[^'";]*?from\s*['"]@netscript\/([\w-]+)|^import\s*['"]@netscript\/([\w-]+)|\bimport\(\s*['"]@netscript\/([\w-]+)/gm;

/** Removes comments and template literal bodies so scaffold snippets are never mistaken for imports. */
function stripTemplatesAndComments(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  const templateDepths: number[] = [];
  let braceDepth = 0;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
    } else if (c === "'" || c === '"') {
      const q = c;
      out += c;
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\' && i + 1 < n) {
          out += src[i] + src[i + 1];
          i += 2;
        } else {
          out += src[i];
          i++;
        }
      }
      if (i < n) {
        out += src[i];
        i++;
      }
    } else if (
      c === '`' ||
      (c === '}' && templateDepths.length > 0 && templateDepths.at(-1) === braceDepth)
    ) {
      if (c === '}') templateDepths.pop();
      else out += '""';
      i++;
      while (i < n && src[i] !== '`') {
        if (src[i] === '\\' && i + 1 < n) {
          i += 2;
        } else if (src[i] === '$' && src[i + 1] === '{') {
          templateDepths.push(braceDepth);
          out += ' ';
          i += 2;
          break;
        } else {
          if (src[i] === '\n') out += '\n';
          i++;
        }
      }
      if (i < n && src[i] === '`') i++;
    } else {
      if (c === '{') braceDepth++;
      else if (c === '}') braceDepth--;
      out += c;
      i++;
    }
  }
  return out;
}

/** The packages that the source below a folder imports. */
function importsOf(folder: string, found = new Set<string>()): Set<string> {
  for (const { name, isDirectory } of Deno.readDirSync(folder)) {
    const path = join(folder, name);
    if (isDirectory) {
      if (!UNSHIPPED.test(name)) importsOf(path, found);
    } else if (/\.tsx?$/.test(name) && !/[._]test\.tsx?$/.test(name)) {
      const clean = stripTemplatesAndComments(Deno.readTextFileSync(path));
      for (const match of clean.matchAll(IMPORT)) {
        found.add(match[1] ?? match[2] ?? match[3]);
      }
    }
  }
  return found;
}

/** What each published package uses, by its name without the scope. */
export function readUses(): Map<string, string[]> {
  const uses = new Map<string, string[]>();
  for (const area of ['packages', 'plugins']) {
    for (const { name, isDirectory } of Deno.readDirSync(join(REPOSITORY, area))) {
      if (!isDirectory) continue;
      const folder = join(REPOSITORY, area, name);
      const config = JSON.parse(Deno.readTextFileSync(join(folder, 'deno.json')));
      const id = config.name.split('/')[1];
      const found = importsOf(folder);
      found.delete(id);
      uses.set(id, [...found].sort());
    }
  }
  return uses;
}

// Prefer an introduction when the package's most frequent mention is in a narrow example.
// Resolve titles and URLs from this build, including pages written with Vento.
const introductions: Record<string, string> = {
  contracts: '/explanation/contracts/',
  cli: '/cli-reference/',
  plugin: '/explanation/plugin-system/',
  'plugin-frontend-core': '/orchestration-runtime/how-to/author-a-plugin/',
  'devtools-core': '/explanation/plugin-system/',
  'plugin-notifications-core': '/design-system/components/notification-feed/',
  'plugin-notifications': '/design-system/components/notification-inbox/',
  'fresh-ui-themes': '/web-layer/how-to/theme-your-app/',
  'fresh-ui': '/web-layer/fresh-ui/',
  fresh: '/web-layer/builders/',
  'fresh-runtime': '/web-layer/server/',
  ai: '/ai/engine/',
  'plugin-workers': '/background-processing/workers/',
  'plugin-triggers': '/durable-workflows/triggers/',
  logger: '/observability/telemetry/',
};
for (const transport of ['sms', 'email', 'push-webpush', 'push-fcm']) {
  introductions[transport] = '/reference/plugin-notifications/';
}

/** Every package with its reference, a guide and the packages that it uses. */
export function buildExplorer(
  manifest: DocsSiteManifest,
  uses: ReadonlyMap<string, readonly string[]> = readUses(),
): Explorer {
  const pages = manifest.pages.filter((p) => p.markdownTwin);
  const url = (path: string) => resolveDocsUrl(manifest.baseUrl, path);
  const corpus = pages.map((page) => {
    const text = page.markdownTwin!.content;
    const names = [...text.matchAll(/@netscript\/([a-z0-9-]+)/g)].map((m) => m[1]);
    return { page, text, names };
  });
  const describe = (name: string): PackageNode => {
    if (name === 'bench') {
      return {
        id: name,
        summary:
          'Runs a coding agent in an isolated sandbox and tests the NetScript service that it builds.',
        reference: url('/benchmarks/'),
        uses: uses.get(name)!.filter((other) => uses.has(other)),
      };
    }
    const id = name.replace(/^plugin-(sagas|workers|triggers|streams)$/, '$1');
    const ref = corpus.find((item) => item.page.logicalUrl === '/reference/' + id + '/');
    if (!ref) throw new Error('Missing Explorer reference for ' + id);
    const introduction = introductions[name];
    const guide = introduction
      ? pages.find((page) => page.logicalUrl === introduction)
      : corpus.filter((item) => item.page.lane !== 'reference' && item.names.includes(name))
        .sort((a, b) =>
          b.names.filter((n) => n === name).length - a.names.filter((n) => n === name).length
        )[0]?.page;
    if (introduction && !guide) throw new Error('Missing Explorer guide ' + introduction);
    const summary = ref.text.split(/\n\s*\n/).slice(1).find((p) => /^[A-Za-z]/.test(p))?.replace(
      /\[([^\]]+)\]\([^)]+\)/g,
      '$1',
    ).replace(/[*`]/g, '').replace(/\s+/g, ' ').split(
      /(?<=\.) /,
    )[0] || ref.page.description;
    return {
      id: name,
      summary,
      reference: url(ref.page.logicalUrl),
      guide: guide && { title: guide.title, href: url(guide.logicalUrl) },
      uses: uses.get(name)!.filter((other) => uses.has(other)),
    };
  };
  const names = Object.values(GROUPS).flatMap((list) => list.split(' '));
  const wrong = [...uses.keys()].filter((id) => !names.includes(id))
    .concat(names.filter((id, i) => !uses.has(id) || names.indexOf(id) !== i));
  if (wrong.length) throw new Error('One Explorer group for each package: ' + wrong.join(', '));
  return Object.entries(GROUPS).map(([name, list]) => ({
    name,
    packages: list.split(' ').map(describe),
  }));
}

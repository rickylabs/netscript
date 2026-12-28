/** R8 checks declarations, named imports and shell invocations against the two public surfaces. */
import { parse } from 'npm:@babel/parser@8.1.9';
import { join } from '@std/path';
import { isNode, LineCounter, parseDocument } from 'jsr:@eemeli/yaml@^2.9.1';
import { frontMatterLength, readFrontMatter } from '../../../../apps/docs/content/front-matter.ts';
import { Problems } from '../../../../apps/docs/content/problems.ts';
import { decodeExportSurfaceRows } from '../../../../packages/mcp/src/infrastructure/export-surfaces/embedded-export-surface-corpus.ts';
import {
  EXPORT_SURFACE_FRAMEWORK_VERSION,
  EXPORT_SURFACE_ROWS,
} from '../../../../packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts';
import { type CliCommand, loadPublicCommandTree } from '../cli-command-tree.ts';
import { isTerminal, pageNodes, readJson, sha256, writeJson } from '../page-source.ts';
import { type GradeFinding, type GradeRuleResult, type PageOptions, verdict } from './types.ts';

let symbols: Promise<Map<string, string[]>> | undefined;
let tree: Promise<CliCommand> | undefined;
async function signatures() {
  const { entries } = await decodeExportSurfaceRows(
    EXPORT_SURFACE_ROWS,
    EXPORT_SURFACE_FRAMEWORK_VERSION,
  );
  const index = new Map<string, string[]>();
  for (const { packageName, subpath, symbol, signature, kind } of entries) {
    const name = packageName + subpath.slice(1) + '#' + symbol;
    const values = index.get(name) ?? [];
    values.push(kind + ' ' + signature);
    index.set(name, values);
  }
  return index;
}

interface Word {
  text: string;
  line: number;
}

const DENO_VALUE_FLAGS = new Set([
  '-c',
  '--config',
  '--import-map',
  '--lock',
  '--env-file',
  '--ext',
  '--inspect',
  '--inspect-brk',
  '--inspect-wait',
  '--location',
  '--seed',
  '--v8-flags',
  '--minimum-dependency-age',
  '--cert',
]);

/** Keep physical lines across continuations. Quoted arguments and comments cannot add flags. */
function invocations(script: string, first: number): Word[][] {
  const commands: Word[][] = [];
  let words: Word[] = [];
  let line = first;
  const flush = () => {
    while (words[0]?.text === '$' || /^\w+=/.test(words[0]?.text ?? '')) words.shift();
    if (words[0]?.text === 'netscript') {
      commands.push(words);
    } else if (words[0]?.text === 'deno' && words[1]?.text === 'run') {
      let i = 2;
      while (i < words.length && words[i]!.text.startsWith('-')) {
        const flag = words[i]!.text;
        i++;
        if (!flag.includes('=') && DENO_VALUE_FLAGS.has(flag) && i < words.length) i++;
      }
      if (/^jsr:@netscript\/cli(?:@[^\s]+)?$/.test(words[i]?.text ?? '')) {
        commands.push([{ text: 'netscript', line: words[i]!.line }, ...words.slice(i + 1)]);
      }
    }
    words = [];
  };
  for (
    const m of script.matchAll(/\\\n|#[^\n]*|[\n;&|]|(?:'[^']*'|"(?:\\.|[^"\\])*"|[^\s;&|'"])+/g)
  ) {
    const text = m[0];
    if (/^[\n;&|]$/.test(text)) flush();
    else if (text !== '\\\n' && !text.startsWith('#')) words.push({ text, line });
    line += text.split('\n').length - 1;
  }
  flush();
  return commands;
}

function commandName(
  root: CliCommand,
  words: Word[],
  declaration: boolean,
  fail: (line: number, message: string) => void,
): string | undefined {
  if (words[0]?.text !== 'netscript') return;
  const names = ['netscript'];
  let command = root;
  for (const word of words.slice(1)) {
    if (word.text.startsWith('-')) break;
    const child = command.getCommands().find((c) =>
      c.getName() === word.text || c.getAliases().includes(word.text)
    );
    if (!child) {
      if (command.getCommands().length || (declaration && command.getArguments().length === 0)) {
        fail(word.line, `Unknown public command "${names.join(' ')} ${word.text}".`);
        return;
      }
      break;
    }
    names.push(child.getName());
    command = child;
  }
  const name = names.join(' ');
  const flags = new Set(['--help', '-h', ...command.getOptions().flatMap((o) => o.flags)]);
  if (command === root) {
    flags.add('--version');
    flags.add('-V');
  }
  for (const { text, line } of words.slice(names.length)) {
    if (text === '--') break;
    const flag = text.split('=')[0]!;
    if (/^-[a-z-]/i.test(flag) && !flags.has(flag)) {
      fail(line, `Unknown option "${flag}" for ${name}.`);
    }
  }
  return name;
}

export async function checkR8Names(
  { file, source, content, key, writeLock }: PageOptions & { writeLock?: boolean },
): Promise<GradeRuleResult> {
  const findings: GradeFinding[] = [];
  const fail = (line: number, message: string) => {
    findings.push({ file, line, message });
  };
  const problems = new Problems();
  const matter = readFrontMatter(source, file, problems);
  if (!matter) return verdict('R8', 'Names', [...problems.all()], '');
  // Locate the declaration itself, even if the command is also in the title or task.
  const lines = new LineCounter();
  const yaml = parseDocument(
    source.slice(0, frontMatterLength(source)).replace(/^---\n/, '\n').replace(/\n---\n?$/, '\n'),
    { lineCounter: lines },
  );
  const lineOf = (value: string) => {
    const field = value.startsWith('@') ? 'symbols' : 'commands';
    const node = yaml.getIn([field, matter[field].indexOf(value)], true);
    return isNode(node) && node.range ? lines.linePos(node.range[0]).line : 1;
  };
  const index = await (symbols ??= signatures());
  const hashes: Record<string, string> = {};
  for (const name of [...matter.symbols].sort()) {
    const entries = index.get(name);
    if (!entries) fail(lineOf(name), `Unknown export "${name}".`);
    else hashes[name] = await sha256(JSON.stringify(entries.toSorted()));
  }
  const root = await (tree ??= loadPublicCommandTree());
  const declared = new Set<string>();
  for (const value of matter.commands) {
    const line = lineOf(value);
    const words = value.split(/\s+/).map((text) => ({ text, line }));
    const name = commandName(root, words, true, fail);
    if (name) declared.add(name);
    else if (words[0]?.text !== 'netscript') {
      fail(line, `Expected a public netscript command. Found "${value}".`);
    }
  }
  for (const item of pageNodes(source)) {
    const { node, line } = item;
    if (node.type !== 'code') continue;
    if (isTerminal(item)) {
      for (const words of invocations(node.value, line + 1)) {
        const name = commandName(root, words, false, fail);
        if (name && !declared.has(name)) fail(words[0]!.line, `Add "${name}" to commands.`);
      }
    }
    if (
      !['ts', 'typescript', 'tsx'].includes(node.lang ?? '') ||
      node.meta?.startsWith('no-check:') || !node.value.includes('@netscript/')
    ) continue;
    try {
      const ast = parse(node.value, {
        sourceType: 'module',
        plugins: node.lang === 'tsx' ? ['typescript', 'jsx'] : ['typescript'],
        allowReturnOutsideFunction: true,
      });
      for (const statement of ast.program.body) {
        if (
          statement.type === 'ImportDeclaration' &&
          statement.source.value.startsWith('@netscript/')
        ) {
          for (const spec of statement.specifiers) {
            if (spec.type !== 'ImportSpecifier') continue;
            const symbol = spec.imported.type === 'Identifier'
              ? spec.imported.name
              : spec.imported.value;
            const name = statement.source.value + '#' + symbol;
            const at = line + (spec.loc?.start.line ?? 1);
            if (!index.has(name)) fail(at, `Unknown export "${name}".`);
            if (!matter.symbols.includes(name)) fail(at, `Add "${name}" to symbols.`);
          }
        } else if (
          statement.type === 'ExportNamedDeclaration' &&
          statement.source?.value.startsWith('@netscript/')
        ) {
          for (const spec of statement.specifiers) {
            if (spec.type !== 'ExportSpecifier') continue;
            const symbol = spec.local.type === 'Identifier' ? spec.local.name : spec.local.value;
            const name = statement.source.value + '#' + symbol;
            const at = line + (spec.loc?.start.line ?? 1);
            if (!index.has(name)) fail(at, `Unknown export "${name}".`);
            if (!matter.symbols.includes(name)) fail(at, `Add "${name}" to symbols.`);
          }
        }
      }
    } catch (e) {
      fail(line, `Cannot read imports. ${e instanceof Error ? e.message : e}`);
    }
  }
  // Matches docs/site/_plan/16-docs-engine-plan.md (`docs/content/_data/locks/<page>.json`),
  // backed by the embedded export surface corpus (built from `deno doc --json`).
  const path = join(content, '_data/locks', key + '.json');
  if (writeLock && !findings.length && matter.symbols.length > 0) {
    await writeJson(path, { schemaVersion: 1, symbols: hashes });
  }
  if (matter.symbols.length) {
    const lock = await readJson(path) as {
      schemaVersion?: number;
      symbols?: Record<string, string>;
    } | undefined;
    for (const [name, hash] of Object.entries(hashes)) {
      if (lock?.schemaVersion !== 1 || lock.symbols?.[name] !== hash) {
        const reason = !lock
          ? 'Missing lock'
          : !lock.symbols?.[name]
          ? 'Missing symbol in lock'
          : 'Stale signature lock';
        fail(
          lineOf(name),
          `${reason} for "${name}". Review the export and run docs:grade with --write-lock.`,
        );
      }
    }
  }
  return verdict(
    'R8',
    'Names',
    findings,
    `${matter.symbols.length} symbols and ${declared.size} commands checked`,
  );
}

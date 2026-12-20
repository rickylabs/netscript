import { dirname, relative, resolve } from '@std/path';
import { pageKey } from '../../../apps/docs/content/links.ts';
import { lineOf, parseBody, visit } from '../../../apps/docs/content/page.ts';
import type { Nodes } from 'npm:@types/mdast@^4.0.4';

export function receiptKey(content: string, file: string): string {
  const path = relative(content, resolve(file)).replaceAll('\\', '/');
  return pageKey(path.startsWith('../') ? path.split('/').at(-1)! : path) || 'index';
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await Deno.mkdir(dirname(path), { recursive: true });
  await Deno.writeTextFile(path, JSON.stringify(value, null, 2) + '\n');
}

export async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await Deno.readTextFile(path));
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return undefined;
    if (e instanceof SyntaxError) return null;
    throw e;
  }
}

export async function sha256(text: string): Promise<string> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
    .toHex();
}

export interface PageNode {
  node: Nodes;
  line: number;
  role: string;
  notes: Record<string, string>;
}

/** Keep source positions even when R4 rejects the front matter. Notes apply to the next node. */
export function pageNodes(source: string, topLevel: boolean = false): PageNode[] {
  const nodes: PageNode[] = [];
  let role = 'body';
  let notes: Record<string, string> = {};
  const root = parseBody(source);
  const collect = (node: Nodes) => {
    if (node.type === 'html') {
      const comment = /^<!--\s*([\s\S]*?)\s*-->$/.exec(node.value)?.[1];
      if (comment) {
        for (const part of comment.split(' | ')) {
          const field = /^([\w -]+):\s*(.*)$/.exec(part.trim());
          if (!field) continue;
          if (field[1] === 'role') {
            role = field[2]!.trim();
            notes = {};
          }
          notes[field[1]!] = field[2]!.trim();
        }
      }
    }
    nodes.push({ node, line: lineOf(node), role, notes: { ...notes } });
    if (node.type !== 'html') notes = {};
    else delete notes.role;
  };
  if (topLevel) root.children.forEach(collect);
  else visit(root.children, collect);
  return nodes;
}

export function isTerminal({ node, notes, role }: PageNode): boolean {
  return node.type === 'code' && role !== 'result' &&
    (/^(?:bash|sh|shell|console|terminal|zsh)$/i.test(node.lang ?? '') ||
      (notes.file === 'Terminal' && (!node.lang || node.lang === 'text')));
}

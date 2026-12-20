import { join, toFileUrl } from '@std/path';

/** A position in a file. Both numbers start at 0, as in the Language Server Protocol. */
export interface Position {
  readonly line: number;
  readonly character: number;
}

/** A message of the compiler about a file. */
export interface Diagnostic {
  readonly range: { readonly start: Position; readonly end: Position };
  /** 1 is an error. */
  readonly severity?: number;
  readonly code?: string | number;
  readonly source?: string;
  readonly message: string;
}

/** Where a name is defined. */
export interface Definition {
  readonly uri: string;
  readonly line: number;
}

interface Message {
  readonly id?: number;
  readonly method?: string;
  readonly params?: unknown;
  readonly result?: unknown;
  readonly error?: { readonly message: string };
}

type Uri = { readonly targetUri: string } | { readonly uri: string };

const ANSWER_LIMIT_MS = 120_000;

/**
 * A session with `deno lsp`, the language server of Deno.
 *
 * An editor asks the same server, so a page shows what a reader sees in their own project.
 */
export class LanguageServer implements AsyncDisposable {
  readonly #process: Deno.ChildProcess;
  readonly #writer: WritableStreamDefaultWriter<Uint8Array<ArrayBuffer>>;
  readonly #waiting = new Map<number, PromiseWithResolvers<unknown>>();
  readonly #open = new Set<string>();
  readonly #root: string;
  #id = 0;
  #version = 0;

  private constructor(root: string) {
    this.#root = root;
    this.#process = new Deno.Command(Deno.execPath(), {
      args: ['lsp', '--quiet'],
      cwd: root,
      stdin: 'piped',
      stdout: 'piped',
      stderr: 'null',
    }).spawn();
    this.#writer = this.#process.stdin.getWriter();
    this.#read().catch((error) => this.#fail(error));
  }

  /** Start a server for the project in `root`, which has a `deno.json`. */
  static async start(root: string): Promise<LanguageServer> {
    const server = new LanguageServer(root);
    const uri = toFileUrl(root).href;
    await server.#request('initialize', {
      processId: Deno.pid,
      rootUri: uri,
      workspaceFolders: [{ uri, name: 'example' }],
      capabilities: {
        textDocument: {
          hover: { contentFormat: ['markdown'] },
          definition: { linkSupport: true },
          diagnostic: {},
        },
        workspace: { configuration: true },
      },
    });
    server.#send({ method: 'initialized', params: {} });
    return server;
  }

  /** Give the server the text of a file. The text does not have to be on the disk. */
  write(path: string, text: string): void {
    const uri = this.#uri(path);
    // The server keeps what it read of a version, so a file that opens again needs a new one.
    const version = ++this.#version;
    if (!this.#open.has(path)) {
      this.#open.add(path);
      const languageId = path.endsWith('x') ? 'typescriptreact' : 'typescript';
      this.#send({
        method: 'textDocument/didOpen',
        params: { textDocument: { uri, languageId, version, text } },
      });
      return;
    }
    this.#send({
      method: 'textDocument/didChange',
      params: { textDocument: { uri, version }, contentChanges: [{ text }] },
    });
  }

  /** Forget the given text, so that the file on the disk counts again. */
  close(path: string): void {
    if (!this.#open.delete(path)) return;
    this.#send({
      method: 'textDocument/didClose',
      params: { textDocument: { uri: this.#uri(path) } },
    });
  }

  /** The text that an editor shows for the name at a position, as Markdown. */
  async hover(path: string, position: Position): Promise<string | undefined> {
    const answer = await this.#request('textDocument/hover', this.#at(path, position)) as
      | { contents: { value: string } | readonly unknown[] }
      | null;
    if (!answer) return undefined;
    return 'value' in answer.contents ? answer.contents.value : undefined;
  }

  /** Where the name at a position is defined. */
  async definition(path: string, position: Position): Promise<Definition | undefined> {
    const answer = await this.#request('textDocument/definition', this.#at(path, position)) as
      | readonly (Uri & {
        targetSelectionRange?: { start: Position };
        range?: { start: Position };
      })[]
      | null;
    const first = answer?.[0];
    if (!first) return undefined;
    return {
      uri: 'targetUri' in first ? first.targetUri : first.uri,
      line: (first.targetSelectionRange ?? first.range)?.start.line ?? 0,
    };
  }

  /** The messages of the compiler about a file. */
  async diagnostics(path: string): Promise<readonly Diagnostic[]> {
    const answer = await this.#request('textDocument/diagnostic', {
      textDocument: { uri: this.#uri(path) },
    }) as { items: readonly Diagnostic[] };
    return answer.items;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.#request('shutdown', null).catch(() => {});
    this.#send({ method: 'exit' });
    await this.#writer.close().catch(() => {});
    await this.#process.status;
  }

  #uri(path: string): string {
    // The server rejects an address with the brackets of a route such as `[id].tsx`.
    return toFileUrl(join(this.#root, path)).href.replace('[', '%5B').replace(']', '%5D');
  }

  #at(path: string, position: Position): unknown {
    return { textDocument: { uri: this.#uri(path) }, position };
  }

  async #request(method: string, params: unknown): Promise<unknown> {
    const id = ++this.#id;
    const answer = Promise.withResolvers<unknown>();
    this.#waiting.set(id, answer);
    const timer = setTimeout(
      () => answer.reject(new Error(`"deno lsp" did not answer "${method}" in time.`)),
      ANSWER_LIMIT_MS,
    );
    this.#send({ id, method, params });
    try {
      return await answer.promise;
    } finally {
      clearTimeout(timer);
      this.#waiting.delete(id);
    }
  }

  #send(message: Message): void {
    const body = new TextEncoder().encode(JSON.stringify({ jsonrpc: '2.0', ...message }));
    const head = new TextEncoder().encode(`Content-Length: ${body.length}\r\n\r\n`);
    const bytes = new Uint8Array(head.length + body.length);
    bytes.set(head);
    bytes.set(body, head.length);
    this.#writer.write(bytes).catch((error) => this.#fail(error));
  }

  async #read(): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = new Uint8Array();
    for await (const chunk of this.#process.stdout) {
      const joined = new Uint8Array(buffer.length + chunk.length);
      joined.set(buffer);
      joined.set(chunk, buffer.length);
      buffer = joined;
      while (true) {
        const end = findHeadEnd(buffer);
        if (end < 0) break;
        const length = Number(
          /Content-Length: (\d+)/i.exec(decoder.decode(buffer.slice(0, end)))?.[1],
        );
        if (buffer.length < end + 4 + length) break;
        this.#receive(JSON.parse(decoder.decode(buffer.slice(end + 4, end + 4 + length))));
        buffer = buffer.slice(end + 4 + length);
      }
    }
    this.#fail(new Error('"deno lsp" stopped.'));
  }

  #receive(message: Message): void {
    if (message.method) {
      if (message.id === undefined) return;
      // The server asks for its settings once for each scope.
      const { items } = (message.params ?? {}) as { items?: readonly unknown[] };
      const result = message.method === 'workspace/configuration'
        ? items?.map(() => ({ enable: true, documentPreloadLimit: 0 }))
        : null;
      this.#send({ id: message.id, result });
      return;
    }
    const answer = this.#waiting.get(message.id!);
    if (message.error) answer?.reject(new Error(`"deno lsp": ${message.error.message}`));
    else answer?.resolve(message.result);
  }

  #fail(error: unknown): void {
    for (const answer of this.#waiting.values()) answer.reject(error);
  }
}

function findHeadEnd(bytes: Uint8Array): number {
  for (let index = 0; index + 3 < bytes.length; index++) {
    if (
      bytes[index] === 13 && bytes[index + 1] === 10 && bytes[index + 2] === 13 &&
      bytes[index + 3] === 10
    ) return index;
  }
  return -1;
}

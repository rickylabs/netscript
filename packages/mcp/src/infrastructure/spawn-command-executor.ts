import type {
  CliExecutionIdentity,
  CommandExecutionRequest,
  CommandExecutionResult,
  CommandExecutorPort,
} from '../domain/command-executor-port.ts';
import { truncateSanitizedTail } from '../domain/db/db-sanitization.ts';
import { MCP_PACKAGE_VERSION } from '../publish-assets.generated.ts';

/** Public CLI invocation used when an outer composition does not inject one. */
export const DEFAULT_CLI_COMMAND: readonly string[] = Object.freeze([
  'deno',
  'run',
  '-A',
  `jsr:@netscript/cli@${MCP_PACKAGE_VERSION}`,
]);
/** Default command deadline in milliseconds. */
export const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;
/** Default maximum combined output tail in bytes. */
export const DEFAULT_OUTPUT_TAIL_BYTES = 4_096;
/** Default upper bound on buffered raw bytes before pre-truncation sanitization. */
export const DEFAULT_MAX_CAPTURE_BYTES = 4_194_304;
/** Environment variable names stripped unconditionally from spawned child processes. */
export const DEFAULT_STRIPPED_ENV_KEYS: readonly string[] = Object.freeze([
  'NETSCRIPT_MCP_APPROVAL_SECRET',
]);

const APPROVAL_SECRET_KEY_RE = /_APPROVAL_SECRET$/i;

/** Configuration for subprocess-backed CLI execution. */
export interface SpawnCommandExecutorOptions {
  /** Executable and fixed arguments placed before the command path. */
  readonly cliCommand?: readonly string[];
  /** Hosting mode represented by the command prefix. */
  readonly mode?: CliExecutionIdentity['mode'];
  /** Version of the CLI represented by the command prefix. */
  readonly version?: string;
  /** Working directory bound to every spawned child process. */
  readonly cwd?: string;
  /** Deadline before the child is terminated. */
  readonly timeoutMs?: number;
  /** Maximum retained bytes across stdout and stderr after pre-truncation sanitization. */
  readonly outputTailBytes?: number;
  /** Maximum raw bytes buffered prior to sanitization (default 4 MiB). */
  readonly maxCaptureBytes?: number;
  /** Additional environment keys stripped from every child process. */
  readonly stripEnvKeys?: readonly string[];
  /** Fixed non-secret environment variables injected into every child process. */
  readonly extraEnv?: Readonly<Record<string, string>>;
}

class BoundedBufferCollector {
  #chunks: Uint8Array[] = [];
  #buffered = 0;
  #seen = 0;

  constructor(private readonly maxCapture: number) {}

  append(chunk: Uint8Array): void {
    this.#seen += chunk.length;
    if (chunk.length === 0) return;
    if (chunk.length >= this.maxCapture) {
      this.#chunks = [chunk.slice(chunk.length - this.maxCapture)];
      this.#buffered = this.maxCapture;
      return;
    }
    this.#chunks.push(chunk);
    this.#buffered += chunk.length;
    while (this.#buffered > this.maxCapture && this.#chunks.length > 0) {
      const overflow = this.#buffered - this.maxCapture;
      const head = this.#chunks[0]!;
      if (head.length <= overflow) {
        this.#chunks.shift();
        this.#buffered -= head.length;
      } else {
        this.#chunks[0] = head.subarray(overflow);
        this.#buffered -= overflow;
      }
    }
  }

  hasAny(): boolean {
    return this.#seen > 0;
  }

  toText(): { readonly text: string; readonly overflowedCapture: boolean } {
    const combined = new Uint8Array(this.#buffered);
    let offset = 0;
    for (const chunk of this.#chunks) {
      combined.set(chunk, offset);
      offset += chunk.length;
    }
    return {
      text: new TextDecoder().decode(combined),
      overflowedCapture: this.#seen > this.maxCapture,
    };
  }
}

async function collect(
  stream: ReadableStream<Uint8Array>,
  collector: BoundedBufferCollector,
): Promise<void> {
  for await (const chunk of stream) collector.append(chunk);
}

function buildScrubbedChildEnv(
  stripKeys: ReadonlySet<string>,
  extraEnv?: Readonly<Record<string, string>>,
  requestEnv?: Readonly<Record<string, string>>,
): Record<string, string> {
  const scrubbed: Record<string, string> = {};
  for (const [key, value] of Object.entries(Deno.env.toObject())) {
    if (stripKeys.has(key) || APPROVAL_SECRET_KEY_RE.test(key)) continue;
    scrubbed[key] = value;
  }
  for (const source of [extraEnv, requestEnv]) {
    if (!source) continue;
    for (const [key, value] of Object.entries(source)) {
      if (stripKeys.has(key) || APPROVAL_SECRET_KEY_RE.test(key)) continue;
      scrubbed[key] = value;
    }
  }
  return scrubbed;
}

/** Executes the public NetScript CLI in its own process with scrubbed env and pre-truncation sanitization. */
export class SpawnCommandExecutor implements CommandExecutorPort {
  /** Truthful identity of the CLI process this adapter executes. */
  readonly identity: CliExecutionIdentity;
  readonly #cliCommand: readonly string[];
  readonly #cwd?: string;
  readonly #timeoutMs: number;
  readonly #outputTailBytes: number;
  readonly #maxCaptureBytes: number;
  readonly #stripEnvKeys: ReadonlySet<string>;
  readonly #extraEnv?: Readonly<Record<string, string>>;

  /** Create an executor with injectable command prefix, working directory, env scrubbing, and bounds. */
  constructor(options: SpawnCommandExecutorOptions = {}) {
    this.#cliCommand = Object.freeze([...(options.cliCommand ?? DEFAULT_CLI_COMMAND)]);
    this.#cwd = options.cwd;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    this.#outputTailBytes = options.outputTailBytes ?? DEFAULT_OUTPUT_TAIL_BYTES;
    this.#maxCaptureBytes = Math.max(
      this.#outputTailBytes,
      options.maxCaptureBytes ?? DEFAULT_MAX_CAPTURE_BYTES,
    );
    this.#stripEnvKeys = new Set([
      ...DEFAULT_STRIPPED_ENV_KEYS,
      ...(options.stripEnvKeys ?? []),
    ]);
    this.#extraEnv = options.extraEnv ? Object.freeze({ ...options.extraEnv }) : undefined;
    if (!this.#cliCommand[0]) throw new TypeError('cliCommand must contain an executable');
    const version = options.version ?? MCP_PACKAGE_VERSION;
    if (!version.trim()) throw new TypeError('version must be non-empty');
    this.identity = Object.freeze({
      mode: options.mode ?? 'standalone',
      version,
      command: this.#cliCommand,
    });
  }

  /** Spawn one command with scrubbed environment and return its sanitized bounded output tail. */
  async execute(request: CommandExecutionRequest): Promise<CommandExecutionResult> {
    const started = performance.now();
    const env = buildScrubbedChildEnv(this.#stripEnvKeys, this.#extraEnv, request.env);
    const child = new Deno.Command(this.#cliCommand[0]!, {
      args: [...this.#cliCommand.slice(1), ...request.path, ...request.args],
      ...(this.#cwd ? { cwd: this.#cwd } : {}),
      clearEnv: true,
      env,
      stdout: 'piped',
      stderr: 'piped',
    }).spawn();
    const collector = new BoundedBufferCollector(this.#maxCaptureBytes);
    const readers = Promise.all([
      collect(child.stdout, collector),
      collect(child.stderr, collector),
    ]);
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), Math.max(1, this.#timeoutMs));
    });
    let status = await Promise.race([child.status, deadline]);
    if (status === undefined) {
      timedOut = true;
      try {
        child.kill('SIGTERM');
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
      status = await child.status;
    }
    if (timer !== undefined) clearTimeout(timer);
    await readers;
    if (timedOut) {
      collector.append(new TextEncoder().encode(`${collector.hasAny() ? '\n' : ''}timed_out`));
    }
    const raw = collector.toText();
    const sanitized = truncateSanitizedTail(raw.text, Math.max(32, this.#outputTailBytes));
    const exitCode = timedOut ? 124 : status.code;
    return {
      executor: this.identity,
      status: exitCode === 0 ? 'pass' : 'fail',
      exitCode,
      durationMs: Math.max(0, Math.round(performance.now() - started)),
      outputTail: sanitized.text,
      truncated: sanitized.truncated || raw.overflowedCapture,
      timedOut,
    };
  }
}

import type {
  Attributes,
  Link,
  SpanContext,
  SpanLinkPort,
  TelemetryProviderDescriptor,
  TelemetryProviderOptions,
  TracerProviderPort,
} from '../../ports/mod.ts';
import {
  defaultSdkLoader,
  type SdkBinding,
  type SdkLoader,
  type SdkMeterProviderHandle,
  type SdkTracerProviderHandle,
} from './sdk-loader.ts';

export {
  defaultSdkLoader,
  type SdkBinding,
  type SdkLoader,
  type SdkMeterProviderHandle,
  type SdkTracerProviderHandle,
};

interface SignalProcessLike {
  readonly on?: (event: string, listener: () => void) => unknown;
  readonly once?: (event: string, listener: () => void) => unknown;
  readonly off?: (event: string, listener: () => void) => unknown;
  readonly removeListener?: (event: string, listener: () => void) => unknown;
  readonly listenerCount?: (event: string) => number;
  readonly kill?: (pid: number, signal?: string) => unknown;
  readonly pid?: number;
}

function getSignalProcess(): SignalProcessLike | undefined {
  if (typeof window !== 'undefined' || globalThis.navigator?.userAgent?.startsWith('Deno/')) {
    return undefined;
  }
  const host = globalThis as { process?: SignalProcessLike };
  try {
    return host.process;
  } catch {
    return undefined;
  }
}

function unrefRuntimeTimer(timer: ReturnType<typeof setTimeout> | undefined): void {
  if (timer === undefined) return;
  if (typeof timer === 'number') {
    if (typeof Deno !== 'undefined' && typeof Deno.unrefTimer === 'function') {
      Deno.unrefTimer(timer);
    }
    return;
  }
  if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
    const unref = (timer as { unref?: unknown }).unref;
    if (typeof unref === 'function') {
      unref.call(timer);
    }
  }
}

/**
 * Capability descriptor for the opt-in SDK-backed OpenTelemetry provider.
 *
 * Unlike the Deno-native provider, a full SDK provider preserves per-link
 * attributes, which the descriptor advertises.
 */
export const otelSdkDescriptor: TelemetryProviderDescriptor = {
  id: 'otel-sdk',
  description: 'Opt-in @opentelemetry/sdk-trace + OTLP/HTTP provider.',
  supportsLinkAttributes: true,
};

/**
 * Opt-in provider adapter backed by the `@opentelemetry/sdk-*` packages.
 *
 * The SDK is loaded lazily through an injectable {@linkcode SdkLoader}, so the
 * default build stays free of the SDK dependency; only selecting this provider
 * pulls it in. On {@linkcode OtelSdkTracerProvider.register} the adapter builds
 * the SDK binding, installs the global provider, and wires flush-on-exit so
 * batched spans and observable meters drain before the process terminates.
 */
export class OtelSdkTracerProvider implements TracerProviderPort {
  /** Capability descriptor advertising attribute-preserving links. */
  readonly descriptor: TelemetryProviderDescriptor = otelSdkDescriptor;

  readonly #options: TelemetryProviderOptions;
  readonly #loadSdk: SdkLoader;
  #binding: SdkBinding | undefined;
  #exitBound = false;
  #boundBeforeUnload = false;
  #boundDenoSigterm = false;
  #boundProcessSigterm: SignalProcessLike | undefined;
  #boundProcessBeforeExit: SignalProcessLike | undefined;

  readonly #onBeforeUnload = (): void => {
    // Best-effort: `beforeunload` cannot await, so this kicks a flush that may
    // not complete. The reliable drain path is an awaited `shutdown()`.
    void this.forceFlush();
  };

  readonly #onProcessBeforeExit = (): void => {
    // Fire at most once so ref'd exporter I/O cannot re-trigger Node/Bun's `beforeExit` loop.
    const proc = this.#boundProcessBeforeExit;
    this.#boundProcessBeforeExit = undefined;
    if (proc) {
      try {
        const detach = proc.off ?? proc.removeListener;
        detach?.call(proc, 'beforeExit', this.#onProcessBeforeExit);
      } catch {
        // Best-effort cleanup.
      }
    }
    this.#onBeforeUnload();
  };

  readonly #onSigterm = (): void => {
    // On Deno (and on Node/Bun when the composing runtime installed its own
    // SIGTERM handler), the composing runtime owns termination and exit code.
    // On Node/Bun with no other SIGTERM listener, re-raise SIGTERM after the
    // bounded drain so registering telemetry never traps process termination.
    const proc = this.#boundProcessSigterm;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void Promise.race([
      this.shutdown(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 5_000);
        unrefRuntimeTimer(timer);
      }),
    ]).catch(() => undefined).finally(() => {
      clearTimeout(timer);
      if (
        proc && typeof proc.kill === 'function' && typeof proc.pid === 'number' &&
        (proc.listenerCount?.('SIGTERM') ?? 0) === 0
      ) {
        try {
          proc.kill(proc.pid, 'SIGTERM');
        } catch {
          // Process may already be exiting or platform lacks POSIX signals.
        }
      }
    });
  };

  /**
   * Construct the SDK provider adapter.
   *
   * @param options Export options (endpoint, protocol, resource attributes).
   * @param loadSdk Loader used to build the SDK binding; defaults to
   * {@linkcode defaultSdkLoader}. Tests inject a fake to avoid a real SDK.
   */
  constructor(
    options: TelemetryProviderOptions = {},
    loadSdk: SdkLoader = defaultSdkLoader,
  ) {
    this.#options = options;
    this.#loadSdk = loadSdk;
  }

  /**
   * Load the SDK, install it as the global provider, and wire flush-on-exit.
   *
   * Idempotent: a second call while already registered resolves without
   * rebuilding the binding.
   */
  async register(): Promise<void> {
    if (this.#binding) {
      return;
    }
    const binding = await this.#loadSdk(this.#options);
    binding.tracerProvider.register();
    this.#binding = binding;
    this.#bindExitFlush();
  }

  /** Flush buffered spans and observable meters without shutting down. */
  async forceFlush(): Promise<void> {
    const binding = this.#binding;
    if (!binding) {
      return;
    }
    await binding.tracerProvider.forceFlush();
    await binding.meterProvider.forceFlush();
  }

  /** Flush and release the SDK trace and meter providers. */
  async shutdown(): Promise<void> {
    const binding = this.#binding;
    if (!binding) {
      return;
    }
    this.#unbindExitFlush();
    this.#binding = undefined;
    await binding.tracerProvider.shutdown();
    await binding.meterProvider.shutdown();
  }

  #bindExitFlush(): void {
    if (this.#exitBound) {
      return;
    }
    if (typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener('beforeunload', this.#onBeforeUnload);
      this.#boundBeforeUnload = true;
    } else {
      const proc = getSignalProcess();
      const bindOnce = proc?.once ?? proc?.on;
      if (typeof bindOnce === 'function') {
        try {
          bindOnce.call(proc, 'beforeExit', this.#onProcessBeforeExit);
          this.#boundProcessBeforeExit = proc;
        } catch {
          // Best-effort exit hook; explicit shutdown remains primary.
        }
      }
    }
    if (typeof Deno !== 'undefined' && typeof Deno.addSignalListener === 'function') {
      try {
        Deno.addSignalListener('SIGTERM', this.#onSigterm);
        this.#boundDenoSigterm = true;
      } catch {
        // SIGTERM is not available on every platform (for example Windows);
        // `beforeunload` and explicit shutdown remain as the flush paths.
      }
    } else {
      const proc = getSignalProcess();
      if (typeof proc?.on === 'function') {
        try {
          proc.on('SIGTERM', this.#onSigterm);
          this.#boundProcessSigterm = proc;
        } catch {
          // Mirror the platform guard above.
        }
      }
    }
    this.#exitBound = true;
  }

  #unbindExitFlush(): void {
    if (!this.#exitBound) {
      return;
    }
    if (this.#boundBeforeUnload && typeof globalThis.removeEventListener === 'function') {
      globalThis.removeEventListener('beforeunload', this.#onBeforeUnload);
      this.#boundBeforeUnload = false;
    }
    if (this.#boundProcessBeforeExit) {
      try {
        const detach = this.#boundProcessBeforeExit.off ??
          this.#boundProcessBeforeExit.removeListener;
        detach?.call(this.#boundProcessBeforeExit, 'beforeExit', this.#onProcessBeforeExit);
      } catch {
        // Mirror the guard in #bindExitFlush.
      }
      this.#boundProcessBeforeExit = undefined;
    }
    if (this.#boundDenoSigterm && typeof Deno !== 'undefined') {
      try {
        Deno.removeSignalListener('SIGTERM', this.#onSigterm);
      } catch {
        // Mirror the guard in #bindExitFlush.
      }
      this.#boundDenoSigterm = false;
    }
    if (this.#boundProcessSigterm) {
      try {
        const detach = this.#boundProcessSigterm.off ?? this.#boundProcessSigterm.removeListener;
        detach?.call(this.#boundProcessSigterm, 'SIGTERM', this.#onSigterm);
      } catch {
        // Mirror the guard in #bindExitFlush.
      }
      this.#boundProcessSigterm = undefined;
    }
    this.#exitBound = false;
  }
}

/**
 * Span-link adapter for the SDK provider.
 *
 * The SDK preserves per-link attributes at export time, so
 * {@linkcode OtelSdkSpanLink.createLink} keeps them on the returned
 * {@linkcode Link}.
 */
export class OtelSdkSpanLink implements SpanLinkPort {
  /** The SDK provider preserves link attributes. */
  readonly supportsLinkAttributes = true;

  /** Build a link to `context`, preserving any attributes. */
  createLink(context: SpanContext, attributes?: Attributes): Link {
    return attributes ? { context, attributes } : { context };
  }
}

/**
 * Create the opt-in SDK-backed tracer provider adapter.
 *
 * @param options Export options passed to the SDK exporters.
 * @param loadSdk Optional loader override (defaults to
 * {@linkcode defaultSdkLoader}).
 * @returns A {@linkcode TracerProviderPort} that loads the SDK on `register`.
 * @example
 * ```ts
 * import { createOtelSdkProvider } from "@netscript/telemetry/otel";
 *
 * const provider = createOtelSdkProvider({ endpoint: "http://localhost:4318" });
 * await provider.register();
 * ```
 */
export function createOtelSdkProvider(
  options?: TelemetryProviderOptions,
  loadSdk?: SdkLoader,
): OtelSdkTracerProvider {
  return new OtelSdkTracerProvider(options, loadSdk);
}

/** Create the SDK span-link adapter. */
export function createOtelSdkSpanLink(): OtelSdkSpanLink {
  return new OtelSdkSpanLink();
}

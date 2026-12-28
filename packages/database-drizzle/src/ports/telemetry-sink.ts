/** One query's lifecycle, bound to a trusted operation before physical dispatch. */
export interface TelemetrySink {
  /** Open a filtered span without accepting the driver's span options. */
  start(): {
    /** Record a sanitized exception. */
    recordException(): void;
    /** Set the error status without the original message. */
    setStatus(): void;
    /** End the span. */
    end(): void;
  };
  /** Convert a driver failure once, before passing it to the native plugins. */
  failure(error: unknown): Error;
  /** Accept only the elapsed time from the collector. */
  finish(durationMs: number): void;
}
